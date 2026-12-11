use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::response::Json;
use serde_json::{json, Value};

use crate::sse::SseHub;
use crate::swr_cache::{spawn_prewarm, SwrEdgeCache};
use crate::AppState;

pub struct HealthTracker {
    pub started_at: Instant,
    upstream_ok: AtomicBool,
}

impl HealthTracker {
    pub fn new() -> Self {
        Self {
            started_at: Instant::now(),
            upstream_ok: AtomicBool::new(false),
        }
    }

    pub fn is_upstream_ok(&self) -> bool {
        self.upstream_ok.load(Ordering::Relaxed)
    }

    pub fn set_upstream_ok(&self, ok: bool) -> bool {
        self.upstream_ok.swap(ok, Ordering::Relaxed)
    }
}

pub fn spawn_health_probe(
    tracker: Arc<HealthTracker>,
    sse: Arc<SseHub>,
    cache: Arc<SwrEdgeCache>,
    client: reqwest::Client,
    upstream_base: String,
    token: String,
) {
    tokio::spawn(async move {
        let url = format!("{}/health", upstream_base);
        loop {
            let ok = match client
                .get(&url)
                .timeout(Duration::from_millis(1500))
                .send()
                .await
            {
                Ok(resp) => resp.status().is_success(),
                Err(_) => false,
            };
            let prev = tracker.set_upstream_ok(ok);
            if ok && !prev {
                cache.invalidate_all();
                spawn_prewarm(
                    cache.clone(),
                    client.clone(),
                    upstream_base.clone(),
                    token.clone(),
                );
                sse.publish_change("machines", "gateway.reconnected", json!({"upstream": "up"}));
                sse.publish_change("sessions", "sessions.changed", json!({}));
                sse.publish_change("rooms", "groups.changed", json!({}));
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}

pub async fn health_handler(State(state): State<Arc<AppState>>) -> Json<Value> {
    let upstream_ok = state.health.is_upstream_ok();
    Json(json!({
        "ok": true,
        "gateway": upstream_ok,
        "hermes": if upstream_ok { "running" } else { "restarting" },
        "native": true,
        "edge": true,
        "push": true,
        "service": "hermes-edge",
        "uptimeSeconds": state.health.started_at.elapsed().as_secs(),
    }))
}
