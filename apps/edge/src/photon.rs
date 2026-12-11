use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tracing::{info, warn};
use uuid::Uuid;

const PHOTON_API_VERSION: &str = "2026-07-01";
const PHOTON_ORIGIN_DEFAULT: &str = "https://api.photon.codes";

#[derive(Clone, Debug)]
pub struct PhotonConfig {
    pub enabled: bool,
    pub project_id: String,
    pub api_key: String,
    pub api_origin: String,
    pub agent_handle: String,
    pub allowed_handles: HashSet<String>,
    pub read_receipts: bool,
    pub queue_db_path: PathBuf,
    pub legacy_cursor_path: PathBuf,
}

impl PhotonConfig {
    pub fn load(hermes_home: &Path) -> Self {
        let env_map = read_dotenv(&hermes_home.join(".env"));
        let get = |k: &str| -> String {
            std::env::var(k)
                .ok()
                .filter(|v| !v.trim().is_empty())
                .or_else(|| env_map.get(k).cloned())
                .unwrap_or_default()
                .trim()
                .to_string()
        };
        let enabled = matches!(
            get("HERMES_EDGE_PHOTON").to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        );
        let project_id = get("PHOTON_PROJECT_ID");
        let api_key = {
            let k = get("PHOTON_API_KEY");
            if k.is_empty() { get("PHOTON_API_TOKEN") } else { k }
        };
        let api_origin = {
            let o = get("PHOTON_API_ORIGIN");
            if o.is_empty() {
                PHOTON_ORIGIN_DEFAULT.to_string()
            } else {
                o.trim_end_matches('/').to_string()
            }
        };
        let agent_handle = normalize_handle(&get("PHOTON_AGENT_HANDLE"));
        let allowed_handles = get("PHOTON_ALLOWED_USERS")
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.trim().is_empty())
            .map(normalize_handle)
            .collect();
        let read_receipts = !matches!(
            get("PHOTON_READ_RECEIPTS").to_ascii_lowercase().as_str(),
            "0" | "false" | "no" | "off"
        );
        let runtime_dir = hermes_home.join("runtime");
        Self {
            enabled: enabled && project_id.starts_with("pho_prj_") && !api_key.is_empty(),
            project_id,
            api_key,
            api_origin,
            agent_handle,
            allowed_handles,
            read_receipts,
            queue_db_path: runtime_dir.join("photon_edge_queue.db"),
            legacy_cursor_path: runtime_dir.join("photon_v2_cursor.json"),
        }
    }
}

pub struct PhotonDurableQueue {
    db_path: PathBuf,
    legacy_cursor_path: PathBuf,
    notify: Arc<Notify>,
    pub connected: AtomicBool,
    pub enqueued_total: AtomicU64,
    pub delivered_total: AtomicU64,
}

impl PhotonDurableQueue {
    pub fn open(db_path: PathBuf, legacy_cursor_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 3000;
             CREATE TABLE IF NOT EXISTS kv (
               k TEXT PRIMARY KEY,
               v TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS inbound_queue (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               seq INTEGER UNIQUE,
               event_json TEXT NOT NULL,
               created_at REAL NOT NULL,
               delivered_at REAL,
               attempts INTEGER NOT NULL DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS idx_inbound_pending
               ON inbound_queue(id) WHERE delivered_at IS NULL;",
        )
        .map_err(|e| e.to_string())?;

        // Seed cursor from Python's photon_v2_cursor.json if our kv has none yet.
        let existing: Option<String> = conn
            .query_row("SELECT v FROM kv WHERE k = 'cursor'", [], |r| r.get(0))
            .ok();
        if existing.is_none() {
            if let Ok(raw) = fs::read_to_string(&legacy_cursor_path) {
                if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                    if let Some(seq) = val.get("seq").and_then(|v| v.as_i64()) {
                        if seq > 0 {
                            let _ = conn.execute(
                                "INSERT OR REPLACE INTO kv (k, v) VALUES ('cursor', ?1)",
                                params![seq.to_string()],
                            );
                        }
                    }
                }
            }
        }

        Ok(Self {
            db_path,
            legacy_cursor_path,
            notify: Arc::new(Notify::new()),
            connected: AtomicBool::new(false),
            enqueued_total: AtomicU64::new(0),
            delivered_total: AtomicU64::new(0),
        })
    }

    pub fn load_cursor(&self) -> i64 {
        let Ok(conn) = Connection::open(&self.db_path) else {
            return 0;
        };
        conn.query_row("SELECT v FROM kv WHERE k = 'cursor'", [], |r| r.get::<_, String>(0))
            .ok()
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(0)
    }

    pub fn save_cursor(&self, seq: i64) {
        if seq <= 0 {
            return;
        }
        if let Ok(conn) = Connection::open(&self.db_path) {
            let _ = conn.execute(
                "INSERT OR REPLACE INTO kv (k, v) VALUES ('cursor', ?1)",
                params![seq.to_string()],
            );
        }
        let now = now_secs();
        let _ = fs::write(
            &self.legacy_cursor_path,
            json!({"seq": seq, "saved_at": now}).to_string(),
        );
    }

    pub fn enqueue(&self, seq: i64, event: &Value) -> Result<bool, String> {
        let conn = Connection::open(&self.db_path).map_err(|e| e.to_string())?;
        let raw = serde_json::to_string(event).map_err(|e| e.to_string())?;
        let inserted = if seq > 0 {
            conn.execute(
                "INSERT OR IGNORE INTO inbound_queue (seq, event_json, created_at) VALUES (?1, ?2, ?3)",
                params![seq, raw, now_secs()],
            )
            .map_err(|e| e.to_string())?
        } else {
            conn.execute(
                "INSERT INTO inbound_queue (seq, event_json, created_at) VALUES (NULL, ?1, ?2)",
                params![raw, now_secs()],
            )
            .map_err(|e| e.to_string())?
        };
        if seq > 0 {
            let _ = conn.execute(
                "INSERT OR REPLACE INTO kv (k, v) VALUES ('cursor', ?1)",
                params![seq.to_string()],
            );
        }
        if inserted > 0 {
            self.enqueued_total.fetch_add(1, Ordering::Relaxed);
            self.notify.notify_one();
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn next_pending(&self) -> Option<(i64, i64, Value)> {
        let conn = Connection::open(&self.db_path).ok()?;
        let row: (i64, Option<i64>, String) = conn
            .query_row(
                "SELECT id, seq, event_json FROM inbound_queue WHERE delivered_at IS NULL ORDER BY id ASC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .ok()?;
        let val = serde_json::from_str::<Value>(&row.2).ok()?;
        Some((row.0, row.1.unwrap_or(0), val))
    }

    pub fn mark_delivered(&self, id: i64, seq: i64) {
        if let Ok(conn) = Connection::open(&self.db_path) {
            let now = now_secs();
            let _ = conn.execute(
                "UPDATE inbound_queue SET delivered_at = ?1, attempts = attempts + 1 WHERE id = ?2",
                params![now, id],
            );
            let _ = conn.execute(
                "DELETE FROM inbound_queue WHERE delivered_at IS NOT NULL AND delivered_at < ?1",
                params![now - 7.0 * 86400.0],
            );
        }
        if seq > 0 {
            self.save_cursor(seq);
        }
        self.delivered_total.fetch_add(1, Ordering::Relaxed);
    }

    pub fn bump_attempt(&self, id: i64) {
        if let Ok(conn) = Connection::open(&self.db_path) {
            let _ = conn.execute(
                "UPDATE inbound_queue SET attempts = attempts + 1 WHERE id = ?1",
                params![id],
            );
        }
    }

    pub fn pending_count(&self) -> i64 {
        let Ok(conn) = Connection::open(&self.db_path) else {
            return 0;
        };
        conn.query_row(
            "SELECT count(*) FROM inbound_queue WHERE delivered_at IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
    }

    pub fn stats_json(&self, enabled: bool) -> Value {
        json!({
            "enabled": enabled,
            "connected": self.connected.load(Ordering::Relaxed),
            "cursor": self.load_cursor(),
            "pending": self.pending_count(),
            "enqueued": self.enqueued_total.load(Ordering::Relaxed),
            "delivered": self.delivered_total.load(Ordering::Relaxed),
        })
    }
}

pub fn spawn_photon_connector(
    cfg: PhotonConfig,
    queue: Arc<PhotonDurableQueue>,
    client: reqwest::Client,
    upstream_base: String,
    edge_token: String,
) {
    if !cfg.enabled {
        return;
    }

    // 1. Durable delivery worker -> Python 127.0.0.1:8788/api/internal/photon/inbound
    {
        let q = queue.clone();
        let http = client.clone();
        let url = format!("{}/api/internal/photon/inbound", upstream_base);
        let tok = edge_token.clone();
        tokio::spawn(async move {
            let mut backoff_ms = 500u64;
            loop {
                if let Some((row_id, seq, event)) = q.next_pending() {
                    let mut req = http
                        .post(&url)
                        .timeout(Duration::from_secs(15))
                        .json(&json!({"event": event}));
                    if !tok.is_empty() {
                        req = req.header("Authorization", format!("Bearer {}", tok));
                    }
                    match req.send().await {
                        Ok(resp) if resp.status().is_success() => {
                            q.mark_delivered(row_id, seq);
                            backoff_ms = 500;
                            continue;
                        }
                        Ok(resp) => {
                            warn!("[photon-edge] Python intake returned {}; retrying", resp.status());
                            q.bump_attempt(row_id);
                        }
                        Err(err) => {
                            warn!("[photon-edge] Python intake unreachable ({}); queued durably", err);
                            q.bump_attempt(row_id);
                        }
                    }
                    tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                    backoff_ms = (backoff_ms * 2).min(5000);
                } else {
                    backoff_ms = 500;
                    tokio::select! {
                        _ = q.notify.notified() => {},
                        _ = tokio::time::sleep(Duration::from_secs(5)) => {},
                    }
                }
            }
        });
    }

    // 2. Resilient Engine.IO v4 / Socket.IO v5 WebSocket subscriber
    tokio::spawn(async move {
        let mut backoff_ms = 1000u64;
        loop {
            match run_socketio_session(&cfg, &queue, &client).await {
                Ok(()) => {
                    backoff_ms = 1000;
                }
                Err(err) => {
                    warn!("[photon-edge] Socket.IO session ended: {}", err);
                }
            }
            queue.connected.store(false, Ordering::Relaxed);
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
            backoff_ms = (backoff_ms * 2).min(30_000);
        }
    });
}

async fn run_socketio_session(
    cfg: &PhotonConfig,
    queue: &Arc<PhotonDurableQueue>,
    client: &reqwest::Client,
) -> Result<(), String> {
    let ws_origin = cfg
        .api_origin
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);
    let ws_url = format!(
        "{}/v1/projects/{}/events/ws/?EIO=4&transport=websocket",
        ws_origin, cfg.project_id
    );
    let mut req = ws_url.into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&format!("Bearer {}", cfg.api_key)).map_err(|e| e.to_string())?,
    );

    let (ws, _) = tokio_tungstenite::connect_async(req)
        .await
        .map_err(|e| format!("ws connect: {}", e))?;
    let (mut sink, mut stream) = ws.split();

    while let Some(msg) = stream.next().await {
        let msg = msg.map_err(|e| format!("ws read: {}", e))?;
        let text = match msg {
            Message::Text(t) => t.to_string(),
            Message::Ping(p) => {
                let _ = sink.send(Message::Pong(p)).await;
                continue;
            }
            Message::Close(_) => return Ok(()),
            _ => continue,
        };

        // Engine.IO v4 packet dispatch
        if text == "2" {
            // Engine.IO ping -> pong
            sink.send(Message::Text("3".into()))
                .await
                .map_err(|e| e.to_string())?;
        } else if text.starts_with('0') {
            // Engine.IO open -> Socket.IO connect default namespace
            sink.send(Message::Text("40".into()))
                .await
                .map_err(|e| e.to_string())?;
        } else if text.starts_with("40") {
            // Socket.IO connected -> emit subscribe with ack id 0
            let cursor = queue.load_cursor();
            let sub_payload = json!([
                "subscribe",
                {
                    "startSeq": cursor,
                    "apiVersion": PHOTON_API_VERSION,
                }
            ]);
            let frame = format!("420{}", sub_payload);
            sink.send(Message::Text(frame.into()))
                .await
                .map_err(|e| e.to_string())?;
        } else if let Some(rest) = text.strip_prefix("430") {
            // Subscribe ack
            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(rest) {
                if let Some(res) = arr.first() {
                    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                        let start_seq = res.get("startSeq").and_then(|v| v.as_i64()).unwrap_or(0);
                        if queue.load_cursor() == 0 && start_seq > 0 {
                            queue.save_cursor(start_seq);
                        }
                        queue.connected.store(true, Ordering::Relaxed);
                        info!(
                            "[photon-edge] Subscribed to {} (startSeq={})",
                            cfg.project_id,
                            queue.load_cursor()
                        );
                    } else {
                        return Err(format!("subscribe rejected: {}", res));
                    }
                }
            }
        } else if let Some(rest) = text.strip_prefix("42") {
            // Socket.IO EVENT packet: 42["delivery", event, meta]
            let json_start = rest.find('[').unwrap_or(0);
            if let Ok(arr) = serde_json::from_str::<Vec<Value>>(&rest[json_start..]) {
                if arr.first().and_then(|v| v.as_str()) == Some("delivery") {
                    if let Some(event) = arr.get(1) {
                        let seq = arr
                            .get(2)
                            .and_then(|m| m.get("seq"))
                            .and_then(|v| v.as_i64())
                            .unwrap_or(0);
                        if let Ok(true) = queue.enqueue(seq, event) {
                            spawn_instant_ack(cfg.clone(), client.clone(), event.clone());
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

/// Immediately send iMessage read receipt + typing indicator from Rust (<100ms) while Python handles the turn.
fn spawn_instant_ack(cfg: PhotonConfig, client: reqwest::Client, event: Value) {
    if event.get("type").and_then(|v| v.as_str()) != Some("message.received") {
        return;
    }
    let msg = event
        .get("data")
        .and_then(|d| d.get("object").or(Some(d)))
        .cloned()
        .unwrap_or(Value::Null);
    if msg.get("sentBy").and_then(|s| s.get("kind")).and_then(|v| v.as_str()) != Some("human")
        || msg.get("receivedBy").and_then(|s| s.get("kind")).and_then(|v| v.as_str()) != Some("agent")
    {
        return;
    }
    let sender_handle = normalize_handle(
        msg.get("sentBy")
            .and_then(|s| s.get("handle"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    );
    if !cfg.allowed_handles.is_empty() && !cfg.allowed_handles.contains(&sender_handle) {
        return;
    }
    let agent_handle = normalize_handle(
        msg.get("receivedBy")
            .and_then(|s| s.get("handle"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    );
    if !cfg.agent_handle.is_empty() && !agent_handle.is_empty() && agent_handle != cfg.agent_handle {
        return;
    }
    let ctype = msg
        .get("content")
        .and_then(|c| c.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if matches!(ctype, "typing" | "message.read" | "message.delete") {
        return;
    }
    let space_id = msg
        .get("space")
        .and_then(|s| s.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let actor_id = msg
        .get("receivedBy")
        .and_then(|s| s.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let msg_id = msg
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if space_id.is_empty() || actor_id.is_empty() {
        return;
    }

    tokio::spawn(async move {
        let auth = format!("Bearer {}", cfg.api_key);
        if cfg.read_receipts {
            let read_url = format!(
                "{}/v1/projects/{}/spaces/{}/read?actorId={}",
                cfg.api_origin, cfg.project_id, space_id, actor_id
            );
            let _ = client
                .post(&read_url)
                .timeout(Duration::from_secs(6))
                .header("Authorization", &auth)
                .header("Photon-Version", PHOTON_API_VERSION)
                .header("Idempotency-Key", format!("edge-read:{}", msg_id))
                .send()
                .await;
        }
        let msg_url = format!("{}/v1/projects/{}/messages", cfg.api_origin, cfg.project_id);
        let _ = client
            .post(&msg_url)
            .timeout(Duration::from_secs(6))
            .header("Authorization", &auth)
            .header("Photon-Version", PHOTON_API_VERSION)
            .header("Idempotency-Key", format!("edge-typing-{}", Uuid::new_v4().simple()))
            .json(&json!({
                "spaceId": space_id,
                "senderId": actor_id,
                "content": {"type": "typing", "active": true},
            }))
            .send()
            .await;
    });
}

fn normalize_handle(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains('@') {
        return trimmed.to_ascii_lowercase();
    }
    let digits: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '+')
        .collect();
    if digits.is_empty() {
        trimmed.to_ascii_lowercase()
    } else {
        digits
    }
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

pub fn read_dotenv(path: &Path) -> std::collections::HashMap<String, String> {
    let mut out = std::collections::HashMap::new();
    let Ok(raw) = fs::read_to_string(path) else {
        return out;
    };
    for line in raw.lines() {
        let s = line.trim();
        if s.is_empty() || s.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = s.split_once('=') {
            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
            out.insert(k.trim().to_string(), val);
        }
    }
    out
}
