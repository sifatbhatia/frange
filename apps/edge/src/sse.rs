use std::convert::Infallible;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;

use crate::swr_cache::SwrEdgeCache;
use crate::AppState;

#[derive(Clone, Debug)]
pub struct SseFrame {
    pub event_name: String,
    pub data: String,
}

pub struct SseHub {
    tx: broadcast::Sender<SseFrame>,
}

impl SseHub {
    pub fn new() -> Self {
        let (tx, _rx) = broadcast::channel(256);
        Self { tx }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<SseFrame> {
        self.tx.subscribe()
    }

    pub fn subscriber_count(&self) -> usize {
        self.tx.receiver_count()
    }

    pub fn publish_raw(&self, event_name: impl Into<String>, data: impl Into<String>) {
        let _ = self.tx.send(SseFrame {
            event_name: event_name.into(),
            data: data.into(),
        });
    }

    pub fn publish_change(&self, kind: &str, event: &str, payload: Value) {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let msg = json!({
            "kind": kind,
            "event": event,
            "payload": payload,
            "ts": ts,
        });
        self.publish_raw("change", msg.to_string());
    }
}

pub fn spawn_upstream_sse_relay(
    hub: Arc<SseHub>,
    cache: Arc<SwrEdgeCache>,
    client: reqwest::Client,
    upstream_base: String,
    token: String,
) {
    tokio::spawn(async move {
        let url = format!("{}/api/frange/events", upstream_base);
        let mut backoff_ms = 500u64;
        let mut connected_before = false;
        loop {
            let mut req = client.get(&url);
            if !token.is_empty() {
                req = req.header("Authorization", format!("Bearer {}", token));
            }
            match req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    if connected_before {
                        cache.invalidate_all();
                        hub.publish_raw("resync", r#"{"reason":"upstream_reconnected"}"#);
                    }
                    connected_before = true;
                    backoff_ms = 500;
                    let mut stream = resp.bytes_stream();
                    let mut buf = String::new();
                    while let Some(chunk) = stream.next().await {
                        match chunk {
                            Ok(bytes) => {
                                buf.push_str(&String::from_utf8_lossy(&bytes));
                                while let Some(idx) = buf.find("\n\n") {
                                    let raw_frame = buf[..idx].to_string();
                                    buf.drain(..idx + 2);
                                    forward_sse_frame(&hub, &cache, &raw_frame);
                                }
                            }
                            Err(_) => break,
                        }
                    }
                }
                _ => {}
            }
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
            backoff_ms = (backoff_ms * 2).min(5000);
        }
    });
}

fn forward_sse_frame(hub: &SseHub, cache: &SwrEdgeCache, raw: &str) {
    let mut ev_name = String::new();
    let mut data_lines: Vec<&str> = Vec::new();
    for line in raw.lines() {
        let line = line.trim_end_matches('\r');
        if line.is_empty() || line.starts_with(':') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("event:") {
            ev_name = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("data:") {
            data_lines.push(rest.trim_start());
        }
    }
    if ev_name == "ready" || data_lines.is_empty() {
        return;
    }
    let payload_str = data_lines.join("\n");
    if let Ok(val) = serde_json::from_str::<Value>(&payload_str) {
        if let Some(kind) = val.get("kind").and_then(|v| v.as_str()) {
            cache.invalidate_tag(kind);
            if kind == "bots" {
                cache.invalidate_tag("presence");
            }
        }
    }
    let name = if ev_name.is_empty() {
        "change".to_string()
    } else {
        ev_name
    };
    hub.publish_raw(name, payload_str);
}

pub async fn events_handler(
    State(state): State<Arc<AppState>>,
) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>> {
    let rx = state.sse.subscribe();
    let ready = futures_util::stream::once(async {
        Ok::<Event, Infallible>(
            Event::default()
                .event("ready")
                .data(json!({"ok": true, "native": true, "edge": true}).to_string()),
        )
    });
    let live = BroadcastStream::new(rx).filter_map(|item| async move {
        match item {
            Ok(frame) => Some(Ok::<Event, Infallible>(
                Event::default().event(frame.event_name).data(frame.data),
            )),
            Err(_) => Some(Ok(Event::default()
                .event("resync")
                .data(r#"{"reason":"subscriber_lagged"}"#))),
        }
    });
    let combined = ready.chain(live);
    Sse::new(combined).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(20))
            .text("ping"),
    )
}
