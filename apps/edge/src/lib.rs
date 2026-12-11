pub mod config;
pub mod health;
pub mod media;
pub mod proxy;
pub mod sqlite_wal;
pub mod sse;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Json, Response};
use axum::routing::{any, get, post};
use axum::Router;
use serde_json::{json, Value};

use crate::config::EdgeConfig;
use crate::health::{health_handler, HealthTracker};
use crate::media::{serve_media_handler, upload_handler, MediaService};
use crate::proxy::{proxy_to_upstream, try_proxy_buffered, try_proxy_streaming};
use crate::sqlite_wal::WalReader;
use crate::sse::{events_handler, SseHub};

pub struct AppState {
    pub config: EdgeConfig,
    pub client: reqwest::Client,
    pub health: Arc<HealthTracker>,
    pub sse: Arc<SseHub>,
    pub media: MediaService,
    pub wal: WalReader,
}

impl AppState {
    pub fn new(config: EdgeConfig) -> Arc<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_millis(1200))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .expect("build reqwest client");
        let health = Arc::new(HealthTracker::new());
        let sse = Arc::new(SseHub::new());
        let media = MediaService::new(&config);
        let wal = WalReader::new(config.state_db_path.clone());
        Arc::new(Self {
            config,
            client,
            health,
            sse,
            media,
            wal,
        })
    }
}

pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/api/frange/events", get(events_handler))
        .route("/api/media/{*media_id}", get(serve_media_handler))
        .route("/api/uploads", post(upload_handler))
        .route("/api/sessions", get(sessions_with_wal_fallback))
        .route("/api/rooms", get(rooms_with_wal_fallback))
        .route("/api/threads/open", post(threads_open_with_wal_fallback))
        .fallback(any(fallback_proxy))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth_and_cors_middleware,
        ))
        .with_state(state)
}

async fn fallback_proxy(State(state): State<Arc<AppState>>, req: Request<Body>) -> Response {
    proxy_to_upstream(state, req).await
}

async fn sessions_with_wal_fallback(
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
    req: Request<Body>,
) -> Response {
    if state.health.is_upstream_ok() {
        if let Ok(resp) = try_proxy_streaming(&state, req).await {
            return resp;
        }
    }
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

async fn rooms_with_wal_fallback(
    State(state): State<Arc<AppState>>,
    req: Request<Body>,
) -> Response {
    if state.health.is_upstream_ok() {
        if let Ok(resp) = try_proxy_streaming(&state, req).await {
            return resp;
        }
    }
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
        if let Ok(resp) = try_proxy_buffered(&state, Method::POST, &pq, &headers, body_bytes.clone()).await {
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
    match state.wal.read_session_messages(sid, 200).await {
        Ok(val) => wal_fallback_json(val),
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({"error": err}))).into_response(),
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

async fn auth_and_cors_middleware(
    State(state): State<Arc<AppState>>,
    req: Request<Body>,
    next: Next,
) -> Response {
    if req.method() == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        apply_cors(resp.headers_mut());
        return resp;
    }

    if req.uri().path() != "/health" {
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
            let mut resp = (StatusCode::UNAUTHORIZED, Json(json!({"error": "unauthorized"}))).into_response();
            apply_cors(resp.headers_mut());
            return resp;
        }
    }

    let mut resp = next.run(req).await;
    apply_cors(resp.headers_mut());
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
            "ETag, X-Browser-Seq, Content-Range, X-Hermes-Edge, X-Hermes-Edge-Fallback",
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
    use tempfile::tempdir;
    use tower::ServiceExt;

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
    async fn health_auth_wal_fallback_media_webp_and_uploads() {
        let dir = tempdir().unwrap();
        let state = test_state(dir.path());
        let app = build_router(state.clone());

        // 1. /health unauthenticated
        let resp = app
            .clone()
            .oneshot(Request::builder().uri("/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 1024 * 64).await.unwrap()).unwrap();
        assert_eq!(body["edge"], true);
        assert_eq!(body["hermes"], "restarting");

        // 2. Protected route rejects missing/wrong token
        let resp = app
            .clone()
            .oneshot(Request::builder().uri("/api/sessions").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

        // 3. Offline WAL SQLite fallback for /api/sessions, /api/rooms, /api/threads/open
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
        let sess: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 1024 * 64).await.unwrap()).unwrap();
        assert_eq!(sess["sessions"][0]["id"], "s1");

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/rooms")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let rooms: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 1024 * 64).await.unwrap()).unwrap();
        assert_eq!(rooms["rooms"][0]["roomId"], "r1");

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/threads/open")
                    .header("Authorization", "Bearer test-secret")
                    .header("Content-Type", "application/json")
                    .body(Body::from(r#"{"sessionId":"s1"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let open: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 1024 * 64).await.unwrap()).unwrap();
        assert_eq!(open["messages"].as_array().unwrap().len(), 2);

        // 4. /api/uploads writes binary + .meta.json sidecar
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
        let up: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 1024 * 64).await.unwrap()).unwrap();
        let uid = up["id"].as_str().unwrap();
        assert_eq!(std::fs::read(state.config.upload_dir.join(uid)).unwrap(), b"edge-upload-test");
        assert!(state.config.upload_dir.join(format!("{}.meta.json", uid)).is_file());

        // 5. /api/media/{id}: native lossless WebP + ETag 304 + Range 206
        let png_path = state.config.hermes_home.join("grad.png");
        let img = image::RgbaImage::from_fn(64, 64, |x, y| image::Rgba([x as u8, y as u8, 128, 255]));
        img.save(&png_path).unwrap();
        let reg = json!({"m1": {"path": png_path.to_string_lossy()}});
        std::fs::write(state.config.companion_dir.join("media-registry.json"), reg.to_string()).unwrap();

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
        assert_eq!(to_bytes(resp.into_body(), 1024).await.unwrap().len(), 8);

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

        let resp_webp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/media/m1")
                    .header("Authorization", "Bearer test-secret")
                    .header("Accept", "image/webp,image/png")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_webp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn streaming_proxy_and_sse_fanout_live() {
        use futures_util::StreamExt;
        // Spin up a real loopback upstream mock
        let mock_app = Router::new()
            .route("/health", get(|| async { Json(json!({"ok": true})) }))
            .route(
                "/api/echo",
                post(|req: Request<Body>| async move {
                    let q = req.uri().query().unwrap_or("").to_string();
                    let bytes = to_bytes(req.into_body(), 64 * 1024).await.unwrap();
                    Json(json!({"query": q, "body": String::from_utf8_lossy(&bytes)}))
                }),
            )
            .route("/api/sessions", get(|| async { Json(json!({"sessions": [{"id": "live-1", "running": true}]})) }));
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

        // 1. Online /api/sessions proxies to upstream (canonical live state, not WAL fallback)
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
        assert_eq!(resp.headers().get("x-hermes-edge").unwrap(), "1");
        assert!(resp.headers().get("x-hermes-edge-fallback").is_none());
        let sess: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 64 * 1024).await.unwrap()).unwrap();
        assert_eq!(sess["sessions"][0]["id"], "live-1");

        // 2. Arbitrary POST proxy preserves query + body
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/echo?foo=bar")
                    .header("Authorization", "Bearer test-secret")
                    .body(Body::from("hello-edge"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let echoed: Value = serde_json::from_slice(&to_bytes(resp.into_body(), 64 * 1024).await.unwrap()).unwrap();
        assert_eq!(echoed["query"], "foo=bar");
        assert_eq!(echoed["body"], "hello-edge");

        // 3. SSE /api/frange/events emits ready + live change broadcast
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/frange/events?token=test-secret")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let mut stream = resp.into_body().into_data_stream();
        let first = String::from_utf8_lossy(&stream.next().await.unwrap().unwrap()).to_string();
        assert!(first.contains("event: ready"));
        state.sse.publish_change("sessions", "sessions.changed", json!({"id": "live-1"}));
        let second = String::from_utf8_lossy(&stream.next().await.unwrap().unwrap()).to_string();
        assert!(second.contains("event: change") && second.contains("sessions.changed"));

        srv.abort();
    }
}
