use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Json, Response};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::photon::read_dotenv;
use crate::AppState;

const OPENROUTER_CHAT_URL: &str = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_SIDEKICK_MODEL: &str = "nvidia/nemotron-3.5-lightning-30b-a3b";

pub struct FastPathStats {
    pub requests: AtomicU64,
    pub errors: AtomicU64,
}

impl FastPathStats {
    pub fn new() -> Self {
        Self {
            requests: AtomicU64::new(0),
            errors: AtomicU64::new(0),
        }
    }
}

#[derive(Deserialize)]
pub struct FastReplyRequest {
    pub prompt: String,
    pub system: Option<String>,
    pub model: Option<String>,
    #[serde(default)]
    pub stream: bool,
    pub temperature: Option<f32>,
}

pub async fn fast_reply_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<FastReplyRequest>,
) -> Response {
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "prompt is required"}))).into_response();
    }

    let api_key = std::env::var("OPENROUTER_API_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            read_dotenv(&state.config.hermes_home.join(".env"))
                .get("OPENROUTER_API_KEY")
                .cloned()
        })
        .unwrap_or_default();
    if api_key.is_empty() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error": "OPENROUTER_API_KEY not configured for Rust fast-path"})),
        )
            .into_response();
    }

    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_SIDEKICK_MODEL)
        .to_string();

    let mut messages = Vec::with_capacity(2);
    if let Some(sys) = req.system.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        messages.push(json!({"role": "system", "content": sys}));
    }
    messages.push(json!({"role": "user", "content": prompt}));

    let mut payload = json!({
        "model": model,
        "messages": messages,
        "stream": req.stream,
    });
    if let Some(temp) = req.temperature {
        payload["temperature"] = json!(temp);
    }

    state.fast_path.requests.fetch_add(1, Ordering::Relaxed);
    let upstream = state
        .client
        .post(OPENROUTER_CHAT_URL)
        .timeout(Duration::from_secs(45))
        .header("Authorization", format!("Bearer {}", api_key))
        .header("HTTP-Referer", "https://frange.local")
        .header("X-Title", "Interfrange hermes-edge")
        .json(&payload)
        .send()
        .await;

    match upstream {
        Ok(resp) if resp.status().is_success() => {
            if req.stream {
                let mut builder = Response::builder().status(StatusCode::OK);
                if let Some(hdrs) = builder.headers_mut() {
                    hdrs.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream"));
                    hdrs.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
                }
                builder
                    .body(Body::from_stream(resp.bytes_stream()))
                    .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
            } else {
                match resp.json::<Value>().await {
                    Ok(val) => {
                        let text = val
                            .pointer("/choices/0/message/content")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        (
                            StatusCode::OK,
                            Json(json!({
                                "ok": true,
                                "edgeFastPath": true,
                                "model": model,
                                "text": text,
                                "usage": val.get("usage"),
                            })),
                        )
                            .into_response()
                    }
                    Err(err) => {
                        state.fast_path.errors.fetch_add(1, Ordering::Relaxed);
                        (StatusCode::BAD_GATEWAY, Json(json!({"error": err.to_string()}))).into_response()
                    }
                }
            }
        }
        Ok(resp) => {
            state.fast_path.errors.fetch_add(1, Ordering::Relaxed);
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({"error": format!("upstream {}: {}", status, detail)})),
            )
                .into_response()
        }
        Err(err) => {
            state.fast_path.errors.fetch_add(1, Ordering::Relaxed);
            (StatusCode::BAD_GATEWAY, Json(json!({"error": err.to_string()}))).into_response()
        }
    }
}
