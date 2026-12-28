pub mod browser_cache;
pub mod config;
pub mod fast_path;
pub mod health;
pub mod media;
pub mod photon;
pub mod proxy;
pub mod sqlite_wal;
pub mod sse;
pub mod swr_cache;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Json, Response};
use axum::routing::{any, get, post};
use axum::Router;
use serde_json::{json, Value};

use crate::browser_cache::{BrowserFrameCache, CachedBrowserFrame};
use crate::config::EdgeConfig;
use crate::fast_path::{fast_reply_handler, FastPathStats};
use crate::health::{health_handler, HealthTracker};
use crate::media::{serve_media_handler, upload_handler, MediaService};
use crate::photon::{PhotonConfig, PhotonDurableQueue};
use crate::proxy::{proxy_to_upstream, try_proxy_buffered, try_proxy_streaming};
use crate::sqlite_wal::WalReader;
use crate::sse::{events_handler, SseHub};
use crate::swr_cache::{
    fetch_upstream_for_cache, policy_for_get, tags_invalidated_by_mutation, SwrEdgeCache, SwrPolicy,
};

pub struct AppState {
    pub config: EdgeConfig,
    pub photon_config: PhotonConfig,
    pub client: reqwest::Client,
    pub health: Arc<HealthTracker>,
    pub sse: Arc<SseHub>,
    pub swr: Arc<SwrEdgeCache>,
    pub browser_frames: BrowserFrameCache,
    pub media: MediaService,
    pub wal: WalReader,
    pub wal_fallbacks: AtomicU64,
    pub photon_queue: Option<Arc<PhotonDurableQueue>>,
    pub fast_path: FastPathStats,
}

impl AppState {
    pub fn new(config: EdgeConfig) -> Arc<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_millis(1200))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .expect("build reqwest client");
        let photon_config = PhotonConfig::load(&config.hermes_home);
        let photon_queue = PhotonDurableQueue::open(
            photon_config.queue_db_path.clone(),
            photon_config.legacy_cursor_path.clone(),
        )
        .ok()
        .map(Arc::new);
        let health = Arc::new(HealthTracker::new());
        let sse = Arc::new(SseHub::new());
        let swr = Arc::new(SwrEdgeCache::new());
        let browser_frames = BrowserFrameCache::new();
        let media = MediaService::new(&config);
        let wal = WalReader::new(config.state_db_path.clone());
        Arc::new(Self {
            config,
            photon_config,
            client,
            health,
            sse,
            swr,
            browser_frames,
            media,
            wal,
            wal_fallbacks: AtomicU64::new(0),
            photon_queue,
            fast_path: FastPathStats::new(),
        })
    }
}

pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/api/edge/stats", get(edge_stats_handler))
        .route("/api/edge/fast-reply", post(fast_reply_handler))
        .route("/api/frange/events", get(events_handler))
        .route("/api/media/{*media_id}", get(serve_media_handler))
        .route("/api/uploads", post(upload_handler))
        .route("/api/sessions", get(sessions_handler))
        .route("/api/rooms", get(rooms_handler).post(smart_proxy_handler))
        .route("/api/threads/open", post(threads_open_with_wal_fallback))
        .route(
            "/api/browser/live/{session_id}/frame",
            get(browser_frame_cached_handler),
        )
        .fallback(any(smart_proxy_handler))
        .layer(DefaultBodyLimit::disable())
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth_cors_timing_middleware,
        ))
        .with_state(state)
}

async fn edge_stats_handler(State(state): State<Arc<AppState>>) -> Json<Value> {
    let hits = state.swr.hits.load(Ordering::Relaxed);
    let stale = state.swr.stale_hits.load(Ordering::Relaxed);
    let misses = state.swr.misses.load(Ordering::Relaxed);
    let total = hits + stale + misses;
    let hit_pct = if total > 0 {
        ((hits + stale) as f64 / total as f64) * 100.0
    } else {
        0.0
    };
    let photon_stats = match &state.photon_queue {
        Some(q) => q.stats_json(state.photon_config.enabled),
        None => json!({"enabled": false}),
    };
    Json(json!({
        "service": "hermes-edge",
        "version": env!("CARGO_PKG_VERSION"),
        "uptimeSeconds": state.health.started_at.elapsed().as_secs(),
        "upstreamOk": state.health.is_upstream_ok(),
        "sseSubscribers": state.sse.subscriber_count(),
        "swrCache": {
            "entries": state.swr.len(),
            "hits": hits,
            "staleHits": stale,
            "misses": misses,
            "hitRatePct": (hit_pct * 10.0).round() / 10.0,
            "invalidations": state.swr.invalidations.load(Ordering::Relaxed),
        },
        "browserFrameCacheEntries": state.browser_frames.len(),
        "walFallbacks": state.wal_fallbacks.load(Ordering::Relaxed),
        "photon": photon_stats,
        "fastPath": {
            "requests": state.fast_path.requests.load(Ordering::Relaxed),
            "errors": state.fast_path.errors.load(Ordering::Relaxed),
        },
    }))
}

async fn serve_swr_or_proxy(
    state: Arc<AppState>,
    pq: String,
    policy: SwrPolicy,
    req: Request<Body>,
) -> Result<Response, Request<Body>> {
    if let Some(entry) = state.swr.get(&pq) {
        if entry.is_fresh() {
            state.swr.hits.fetch_add(1, Ordering::Relaxed);
            return Ok(entry.to_response("HIT"));
        }
        if entry.is_usable_stale() {
            state.swr.stale_hits.fetch_add(1, Ordering::Relaxed);
            if state.health.is_upstream_ok() {
                let st = state.clone();
                let key = pq.clone();
                let previous = entry.stored_at;
                tokio::spawn(async move {
                    if !st.swr.try_claim_revalidation(&key).await {
                        return;
                    }
                    if let Ok(fresh) = fetch_upstream_for_cache(
                        &st.client,
                        &st.config.upstream_base,
                        &key,
                        &st.config.token,
                        policy,
                    )
                    .await
                    {
                        let changed = st.swr.replace_if_current(&key, previous, fresh);
                        if changed && policy.tag == "sessions" {
                            st.sse.publish_change("sessions", "refreshed", serde_json::Value::Null);
                        }
                    }
                    st.swr.finish_revalidation(&key).await;
                });
            }
            return Ok(entry.to_response("STALE"));
        }
    }

    if !state.health.is_upstream_ok() {
        return Err(req);
    }

    let cache_gen = state.swr.generation();
    state.swr.misses.fetch_add(1, Ordering::Relaxed);
    match fetch_upstream_for_cache(
        &state.client,
        &state.config.upstream_base,
        &pq,
        &state.config.token,
        policy,
    )
    .await
    {
        Ok(entry) => {
            let resp = entry.to_response("MISS");
            state.swr.put_if_generation(pq, entry, cache_gen);
            Ok(resp)
        }
        Err(_) => Err(req),
    }
}

async fn smart_proxy_handler(State(state): State<Arc<AppState>>, req: Request<Body>) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let query = req.uri().query().map(str::to_string);
    let pq = req
        .uri()
        .path_and_query()
        .map(|x| x.as_str().to_string())
        .unwrap_or_else(|| path.clone());

    if method == Method::GET {
        if let Some(policy) = policy_for_get(&path, query.as_deref()) {
            match serve_swr_or_proxy(state.clone(), pq, policy, req).await {
                Ok(resp) => return resp,
                Err(orig_req) => return proxy_to_upstream(state, orig_req).await,
            }
        }
    } else {
        for tag in tags_invalidated_by_mutation(&path) {
            state.swr.invalidate_tag(tag);
        }
    }
    proxy_to_upstream(state, req).await
}

async fn sessions_handler(
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
    req: Request<Body>,
) -> Response {
    let pq = req
        .uri()
        .path_and_query()
        .map(|x| x.as_str().to_string())
        .unwrap_or_else(|| "/api/sessions".to_string());
    if let Some(policy) = policy_for_get("/api/sessions", req.uri().query()) {
        if let Ok(resp) = serve_swr_or_proxy(state.clone(), pq, policy, req).await {
            return resp;
        }
    } else if state.health.is_upstream_ok() {
        if let Ok(resp) = try_proxy_streaming(&state, req).await {
            return resp;
        }
    }

    state.wal_fallbacks.fetch_add(1, Ordering::Relaxed);
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(50);
    let query = params.get("query").cloned();
    match state.wal.list_sessions(limit, query).await {
        Ok(val) => wal_fallback_json(val),
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({"error": err}))).into_response(),
    }
}

async fn rooms_handler(State(state): State<Arc<AppState>>, req: Request<Body>) -> Response {
    let pq = req
        .uri()
        .path_and_query()
        .map(|x| x.as_str().to_string())
        .unwrap_or_else(|| "/api/rooms".to_string());
    if let Some(policy) = policy_for_get("/api/rooms", req.uri().query()) {
        if let Ok(resp) = serve_swr_or_proxy(state.clone(), pq, policy, req).await {
            return resp;
        }
    } else if state.health.is_upstream_ok() {
        if let Ok(resp) = try_proxy_streaming(&state, req).await {
            return resp;
        }
    }

    state.wal_fallbacks.fetch_add(1, Ordering::Relaxed);
    match state.wal.list_rooms().await {
        Ok(val) => wal_fallback_json(val),
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({"error": err}))).into_response(),
    }
}

async fn threads_open_with_wal_fallback(
    State(state): State<Arc<AppState>>,
    req: Request<Body>,
) -> Response {
    let pq = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "/api/threads/open".to_string());
    let headers = req.headers().clone();
    let body_bytes = match axum::body::to_bytes(req.into_body(), 2 * 1024 * 1024).await {
        Ok(b) => b,
        Err(e) => {
            return (StatusCode::BAD_REQUEST, Json(json!({"error": e.to_string()}))).into_response();
        }
    };

    if state.health.is_upstream_ok() {
        if let Ok(resp) =
            try_proxy_buffered(&state, Method::POST, &pq, &headers, body_bytes.clone()).await
        {
            return resp;
        }
    }

    let parsed: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    let sid = parsed
        .get("sessionId")
        .or_else(|| parsed.get("threadId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if sid.is_empty() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({"error": "Hermes gateway is restarting"})),
        )
            .into_response();
    }
    state.wal_fallbacks.fetch_add(1, Ordering::Relaxed);
    // Offline storage cannot establish turn status or continue an upstream cursor.
    if parsed.get("statusOnly") == Some(&Value::Bool(true))
        || parsed.get("historyCursor").is_some_and(Value::is_string)
    {
        return wal_fallback_json(json!({
            "sessionId": sid, "messages": [], "offlineFallback": true
        }));
    }
    let limit = parsed.get("historyLimit").and_then(Value::as_u64).unwrap_or(200).clamp(1, 200);
    let cursor = parsed.get("historyCursor").and_then(Value::as_str).map(str::to_string);
    match state.wal.read_session_messages(sid, limit as usize, cursor).await {
        Ok(val) => wal_fallback_json(val),
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({"error": err}))).into_response(),
    }
}

async fn browser_frame_cached_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(session_id): AxumPath<String>,
    Query(params): Query<HashMap<String, String>>,
    req: Request<Body>,
) -> Response {
    let is_long_poll = params
        .get("wait")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
        > 0;
    let wants_refresh = matches!(
        params.get("refresh").map(String::as_str),
        Some("1" | "true" | "yes")
    );
    let width_key = params.get("w").cloned().unwrap_or_default();
    let cache_key = format!("{}:{}", session_id, width_key);

    if !is_long_poll && !wants_refresh {
        if let Some(cached) = state
            .browser_frames
            .get_fresh(&cache_key, Duration::from_millis(180))
        {
            let inm = req
                .headers()
                .get(header::IF_NONE_MATCH)
                .and_then(|v| v.to_str().ok());
            if inm == Some(cached.etag.as_str()) {
                let mut builder = Response::builder().status(StatusCode::NOT_MODIFIED);
                if let Some(h) = builder.headers_mut() {
                    if let Ok(v) = HeaderValue::from_str(&cached.etag) {
                        h.insert(header::ETAG, v);
                    }
                    if let Ok(v) = HeaderValue::from_str(&cached.seq) {
                        h.insert(HeaderName::from_static("x-browser-seq"), v);
                    }
                    h.insert(
                        HeaderName::from_static("x-hermes-edge-cache"),
                        HeaderValue::from_static("HIT"),
                    );
                }
                return builder
                    .body(Body::empty())
                    .unwrap_or_else(|_| StatusCode::NOT_MODIFIED.into_response());
            }
            let mut builder = Response::builder().status(StatusCode::OK);
            if let Some(h) = builder.headers_mut() {
                if let Ok(v) = HeaderValue::from_str(&cached.content_type) {
                    h.insert(header::CONTENT_TYPE, v);
                }
                if let Ok(v) = HeaderValue::from_str(&cached.etag) {
                    h.insert(header::ETAG, v);
                }
                if let Ok(v) = HeaderValue::from_str(&cached.seq) {
                    h.insert(HeaderName::from_static("x-browser-seq"), v);
                }
                h.insert(
                    HeaderName::from_static("x-hermes-edge-cache"),
                    HeaderValue::from_static("HIT"),
                );
            }
            return builder
                .body(Body::from(cached.body))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
    }

    // Fetch from upstream; cache 200 frames for other viewers (Windows + phone).
    let pq = req
        .uri()
        .path_and_query()
        .map(|x| x.as_str().to_string())
        .unwrap_or_default();
    let url = format!("{}{}", state.config.upstream_base, pq);
    let mut b = state.client.get(&url);
    if !state.config.token.is_empty() {
        b = b.header("Authorization", format!("Bearer {}", state.config.token));
    }
    if let Some(inm) = req.headers().get(header::IF_NONE_MATCH) {
        b = b.header(header::IF_NONE_MATCH, inm);
    }
    match b.send().await {
        Ok(up) => {
            let status = up.status();
            let etag = up
                .headers()
                .get(header::ETAG)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let seq = up
                .headers()
                .get("x-browser-seq")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let ctype = up
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/jpeg")
                .to_string();
            let bytes = up.bytes().await.unwrap_or_default();
            if status == StatusCode::OK && !bytes.is_empty() && !etag.is_empty() {
                state.browser_frames.put(
                    cache_key,
                    CachedBrowserFrame {
                        etag: etag.clone(),
                        seq: seq.clone(),
                        content_type: ctype.clone(),
                        body: bytes.clone(),
                        stored_at: Instant::now(),
                    },
                );
            }
            let mut builder = Response::builder().status(status);
            if let Some(h) = builder.headers_mut() {
                if !etag.is_empty() {
                    if let Ok(v) = HeaderValue::from_str(&etag) {
                        h.insert(header::ETAG, v);
                    }
                }
                if !seq.is_empty() {
                    if let Ok(v) = HeaderValue::from_str(&seq) {
                        h.insert(HeaderName::from_static("x-browser-seq"), v);
                    }
                }
                if status == StatusCode::OK {
                    if let Ok(v) = HeaderValue::from_str(&ctype) {
                        h.insert(header::CONTENT_TYPE, v);
                    }
                }
                h.insert(
                    HeaderName::from_static("x-hermes-edge"),
                    HeaderValue::from_static("1"),
                );
            }
            builder
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({"error": err.to_string()})),
        )
            .into_response(),
    }
}

fn wal_fallback_json(val: Value) -> Response {
    let mut resp = (StatusCode::OK, Json(val)).into_response();
    resp.headers_mut().insert(
        HeaderName::from_static("x-hermes-edge-fallback"),
        HeaderValue::from_static("sqlite-wal"),
    );
    resp
}

async fn auth_cors_timing_middleware(
    State(state): State<Arc<AppState>>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let started = Instant::now();
    if req.method() == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        apply_cors(resp.headers_mut());
        return resp;
    }

    // The native terminal bootstraps from a static page. Its data and input use
    // authenticated fetches, never a token in a resource request URL.
    let terminal_asset = req.method() == Method::GET
        && matches!(
            req.uri().path(),
            "/terminal" | "/terminal/app.js" | "/terminal/xterm.js" | "/terminal/fit.js" | "/terminal/xterm.css"
        );
    if req.uri().path() != "/health" && !terminal_asset {
        let auth_hdr = req
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok());
        let q_tok = req.uri().query().and_then(|q| {
            q.split('&').find_map(|pair| {
                let (k, v) = pair.split_once('=')?;
                if k == "token" {
                    Some(v)
                } else {
                    None
                }
            })
        });
        if !state.config.token_matches(auth_hdr, q_tok) {
            let mut resp =
                (StatusCode::UNAUTHORIZED, Json(json!({"error": "unauthorized"}))).into_response();
            apply_cors(resp.headers_mut());
            return resp;
        }
    }

    let mut resp = next.run(req).await;
    apply_cors(resp.headers_mut());
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    if let Ok(v) = HeaderValue::from_str(&format!("edge;dur={:.2}", ms)) {
        resp.headers_mut()
            .insert(HeaderName::from_static("server-timing"), v);
    }
    resp
}

fn apply_cors(hdrs: &mut axum::http::HeaderMap) {
    let pairs = [
        ("access-control-allow-origin", "*"),
        ("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS"),
        (
            "access-control-allow-headers",
            "Authorization, Content-Type, Accept, If-None-Match, Range",
        ),
        (
            "access-control-expose-headers",
            "ETag, X-Browser-Seq, Content-Range, X-Hermes-Edge, X-Hermes-Edge-Cache, X-Hermes-Edge-Fallback, Server-Timing",
        ),
    ];
    for (k, v) in pairs {
        let name = HeaderName::from_static(k);
        if !hdrs.contains_key(&name) {
            hdrs.insert(name, HeaderValue::from_static(v));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use base64::Engine;
    use rusqlite::Connection;
    use std::sync::atomic::AtomicUsize;
    use tempfile::tempdir;
    use tower::ServiceExt;

    #[tokio::test]
    async fn room_creation_reaches_the_gateway_and_invalidates_the_directory() {
        let upstream = Router::new()
            .route(
                "/api/rooms",
                get(|State(rooms): State<Arc<AtomicUsize>>| async move {
                    Json(json!({"count": rooms.load(Ordering::SeqCst)}))
                })
                .post(|State(rooms): State<Arc<AtomicUsize>>, Json(body): Json<Value>| async move {
                    assert_eq!(body["name"], "Studio");
                    rooms.fetch_add(1, Ordering::SeqCst);
                    Json(json!({"room": {"name": "Studio"}}))
                }),
            )
            .with_state(Arc::new(AtomicUsize::new(0)));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dir = tempdir().unwrap();
        let mut cfg = test_state(dir.path()).config.clone();
        cfg.upstream_base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
        let state = AppState::new(cfg);
        state.health.set_upstream_ok(true);
        let app = build_router(state);
        for (method, expected) in [("GET", 0), ("POST", 0), ("GET", 1)] {
            let request = Request::builder()
                .method(method)
                .uri("/api/rooms")
                .header("Authorization", "Bearer test-secret")
                .header("Content-Type", "application/json")
                .body(if method == "POST" {
                    Body::from(r#"{"name":"Studio","members":["a","b"]}"#)
                } else {
                    Body::empty()
                })
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let bytes = to_bytes(response.into_body(), 1024).await.unwrap();
            let data: Value = serde_json::from_slice(&bytes).unwrap();
            if method == "GET" {
                assert_eq!(data["count"], expected);
            } else {
                assert_eq!(data["room"]["name"], "Studio");
            }
        }
        server.abort();
    }

    fn test_state(tmp: &std::path::Path) -> Arc<AppState> {
        let companion = tmp.join("companion");
        let hermes = tmp.join("hermes");
        let uploads = tmp.join("uploads");
        std::fs::create_dir_all(&companion).unwrap();
        std::fs::create_dir_all(&hermes).unwrap();
        std::fs::create_dir_all(&uploads).unwrap();

        let db_path = hermes.join("state.db");
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE sessions (
               id TEXT PRIMARY KEY, title TEXT, display_name TEXT, model TEXT, source TEXT,
               started_at REAL, last_activity_at REAL, message_count INTEGER,
               profile_name TEXT, hidden INTEGER DEFAULT 0, archived INTEGER DEFAULT 0
             );
             INSERT INTO sessions VALUES ('s1', 'Offline Test', NULL, 'gpt-6', 'gui', 100.0, 200.0, 2, 'default', 0, 0);
             CREATE TABLE hosted_rooms (
               room_id TEXT PRIMARY KEY, name TEXT, members_json TEXT, revision INTEGER,
               created_at REAL, updated_at REAL, disbanded_at REAL
             );
             INSERT INTO hosted_rooms VALUES ('r1', 'thorns', '[{\"profile\":\"thedude\",\"handle\":\"thedude\"}]', 3, 10.0, 20.0, NULL);
             CREATE TABLE messages (
               id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL, active INTEGER DEFAULT 1
             );
             INSERT INTO messages VALUES (1, 's1', 'user', 'hello', 100.0, 1);
             INSERT INTO messages VALUES (2, 's1', 'assistant', 'world', 101.0, 1);",
        )
        .unwrap();

        let cfg = EdgeConfig {
            host: "127.0.0.1".into(),
            port: 0,
            upstream_base: "http://127.0.0.1:1".into(),
            token: "test-secret".into(),
            companion_dir: companion,
            hermes_home: hermes,
            state_db_path: db_path,
            upload_dir: uploads,
        };
        AppState::new(cfg)
    }

    #[tokio::test]
    async fn terminal_shell_can_load_but_terminal_sessions_still_require_pairing() {
        let dir = tempdir().unwrap();
        let app = build_router(test_state(dir.path()));
        for (method, uri, public) in [
            ("GET", "/terminal", true),
            ("GET", "/terminal/app.js", true),
            ("GET", "/terminal/other", false),
            ("POST", "/terminal", false),
            ("GET", "/api/terminal/stream", false),
            ("POST", "/api/terminal/input", false),
            ("POST", "/api/agents/threads", false),
        ] {
            let req = Request::builder().method(method).uri(uri).body(Body::empty()).unwrap();
            let resp = app.clone().oneshot(req).await.unwrap();
            assert_eq!(resp.status() != StatusCode::UNAUTHORIZED, public, "{method} {uri}");
        }
    }

    #[tokio::test]
    async fn offline_history_limits_rows_and_never_confirms_turn_status() {
        let dir = tempdir().unwrap();
        let app = build_router(test_state(dir.path()));
        for (body, count) in [
            (json!({"sessionId": "s1", "historyLimit": 1}), 1),
            (json!({"sessionId": "s1", "statusOnly": true}), 0),
            (json!({"sessionId": "s1", "historyCursor": "older"}), 0),
        ] {
            let req = Request::post("/api/threads/open")
                .header("Authorization", "Bearer test-secret")
                .body(Body::from(body.to_string()))
                .unwrap();
            let resp = app.clone().oneshot(req).await.unwrap();
            let bytes = axum::body::to_bytes(resp.into_body(), 4096).await.unwrap();
            let result: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(result["offlineFallback"], true);
            assert!(result.get("threadId").is_none());
            assert_eq!(result["messages"].as_array().unwrap().len(), count);
            if count == 0 {
                assert!(result.get("running").is_none());
            } else {
                assert_eq!(result["messages"][0]["content"], "world");
            }
        }
    }

    #[tokio::test]
    async fn health_auth_wal_fallback_media_webp_and_uploads() {
        let dir = tempdir().unwrap();
        let state = test_state(dir.path());
        let app = build_router(state.clone());

        let resp = app
            .clone()
            .oneshot(Request::builder().uri("/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert!(resp.headers().get("server-timing").is_some());

        let resp = app
            .clone()
            .oneshot(Request::builder().uri("/api/sessions").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

        // Offline WAL fallback
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/sessions")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get("x-hermes-edge-fallback").unwrap(), "sqlite-wal");

        // /api/uploads sidecar
        let b64 = base64::engine::general_purpose::STANDARD.encode(b"edge-upload-test");
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/uploads")
                    .header("Authorization", "Bearer test-secret")
                    .header("Content-Type", "application/json")
                    .body(Body::from(
                        json!({"name": "demo.txt", "mimeType": "text/plain", "base64": b64}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);

        // Regression: payloads over Axum's old 2MB DefaultBodyLimit must not 413.
        let big_raw = vec![7u8; 2_200_000];
        let big_b64 = base64::engine::general_purpose::STANDARD.encode(&big_raw);
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/uploads")
                    .header("Authorization", "Bearer test-secret")
                    .header("Content-Type", "application/json")
                    .body(Body::from(
                        json!({"name": "big.bin", "mimeType": "application/octet-stream", "base64": big_b64}).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body_bytes = to_bytes(resp.into_body(), 4096).await.unwrap();
        let parsed: Value = serde_json::from_slice(&body_bytes).unwrap();
        assert_eq!(parsed["size"], json!(2_200_000));

        // /api/media/{id} Range 206 + ETag 304 + WebP
        let png_path = state.config.hermes_home.join("grad.png");
        let img = image::RgbaImage::from_fn(64, 64, |x, y| image::Rgba([x as u8, y as u8, 128, 255]));
        img.save(&png_path).unwrap();
        std::fs::write(
            state.config.companion_dir.join("media-registry.json"),
            json!({"m1": {"path": png_path.to_string_lossy()}}).to_string(),
        )
        .unwrap();

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/media/m1")
                    .header("Authorization", "Bearer test-secret")
                    .header("Range", "bytes=0-7")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        let etag = resp.headers().get("etag").unwrap().to_str().unwrap().to_string();

        let resp_304 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/media/m1")
                    .header("Authorization", "Bearer test-secret")
                    .header("If-None-Match", etag)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_304.status(), StatusCode::NOT_MODIFIED);

        // /api/edge/stats
        let stats_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/edge/stats")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(stats_resp.status(), StatusCode::OK);
        let stats: Value = serde_json::from_slice(&to_bytes(stats_resp.into_body(), 64 * 1024).await.unwrap()).unwrap();
        assert_eq!(stats["service"], "hermes-edge");
        assert!(stats["walFallbacks"].as_u64().unwrap() >= 1);
    }

    #[tokio::test]
    async fn swr_cache_hit_mutation_invalidation_and_photon_durable_queue() {
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = hits.clone();
        let mock_app = Router::new()
            .route(
                "/api/bots",
                get(move || {
                    let h = hits_clone.clone();
                    async move {
                        let n = h.fetch_add(1, Ordering::SeqCst) + 1;
                        Json(json!({"bots": [{"name": "thedude", "rev": n}]}))
                    }
                }),
            )
            .route("/api/bots/config", post(|| async { Json(json!({"ok": true})) }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let dir = tempdir().unwrap();
        let mut cfg = test_state(dir.path()).config.clone();
        cfg.upstream_base = format!("http://{}", addr);
        let state = AppState::new(cfg);
        state.health.set_upstream_ok(true);
        let app = build_router(state.clone());

        // 1st GET /api/bots -> MISS (upstream count = 1)
        let r1 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/bots")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r1.headers().get("x-hermes-edge-cache").unwrap(), "MISS");
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // 2nd GET /api/bots -> HIT from Rust RAM (upstream still 1!)
        let r2 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/bots")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r2.headers().get("x-hermes-edge-cache").unwrap(), "HIT");
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // POST /api/bots/config invalidates "bots" tag
        let _ = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/bots/config")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::from("{}"))
                    .unwrap(),
            )
            .await
            .unwrap();

        // 3rd GET /api/bots -> MISS again (fresh rev = 2)
        let r3 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/bots")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r3.headers().get("x-hermes-edge-cache").unwrap(), "MISS");
        assert_eq!(hits.load(Ordering::SeqCst), 2);

        // Phase 2 Photon durable queue: cursor seed, dedup, FIFO delivery
        let legacy = dir.path().join("legacy_cursor.json");
        std::fs::write(&legacy, r#"{"seq": 999}"#).unwrap();
        let q = PhotonDurableQueue::open(dir.path().join("q.db"), legacy).unwrap();
        assert_eq!(q.load_cursor(), 999);
        assert_eq!(q.enqueue(1000, &json!({"id": "e1"})).unwrap(), true);
        assert_eq!(q.enqueue(1000, &json!({"id": "e1"})).unwrap(), false); // deduped by seq
        assert_eq!(q.pending_count(), 1);
        let (row_id, seq, ev) = q.next_pending().unwrap();
        assert_eq!(seq, 1000);
        assert_eq!(ev["id"], "e1");
        q.mark_delivered(row_id, seq);
        assert_eq!(q.pending_count(), 0);
        assert_eq!(q.load_cursor(), 1000);

        srv.abort();
    }
}
