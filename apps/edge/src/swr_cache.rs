use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use bytes::Bytes;
use tokio::sync::Mutex;

#[derive(Clone)]
pub struct CachedEntry {
    pub status: StatusCode,
    pub content_type: String,
    pub body: Bytes,
    pub stored_at: Instant,
    pub fresh_for: Duration,
    pub stale_for: Duration,
    pub tag: &'static str,
}

impl CachedEntry {
    pub fn age(&self) -> Duration {
        self.stored_at.elapsed()
    }

    pub fn is_fresh(&self) -> bool {
        self.age() <= self.fresh_for
    }

    pub fn is_usable_stale(&self) -> bool {
        self.age() <= self.stale_for
    }

    pub fn to_response(&self, cache_state: &'static str) -> Response {
        let mut builder = Response::builder().status(self.status);
        if let Some(hdrs) = builder.headers_mut() {
            if let Ok(ct) = HeaderValue::from_str(&self.content_type) {
                hdrs.insert(axum::http::header::CONTENT_TYPE, ct);
            }
            hdrs.insert(
                HeaderName::from_static("x-hermes-edge"),
                HeaderValue::from_static("1"),
            );
            hdrs.insert(
                HeaderName::from_static("x-hermes-edge-cache"),
                HeaderValue::from_static(cache_state),
            );
        }
        builder
            .body(axum::body::Body::from(self.body.clone()))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
    }
}

pub struct SwrEdgeCache {
    entries: RwLock<HashMap<String, CachedEntry>>,
    revalidating: Mutex<HashSet<String>>,
    generation: AtomicU64,
    pub hits: AtomicU64,
    pub stale_hits: AtomicU64,
    pub misses: AtomicU64,
    pub invalidations: AtomicU64,
}

impl SwrEdgeCache {
    pub fn new() -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            revalidating: Mutex::new(HashSet::new()),
            generation: AtomicU64::new(0),
            hits: AtomicU64::new(0),
            stale_hits: AtomicU64::new(0),
            misses: AtomicU64::new(0),
            invalidations: AtomicU64::new(0),
        }
    }

    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
    }

    pub fn get(&self, key: &str) -> Option<CachedEntry> {
        self.entries.read().ok()?.get(key).cloned()
    }

    pub fn put(&self, key: String, entry: CachedEntry) {
        if let Ok(mut map) = self.entries.write() {
            if map.len() > 256 {
                map.retain(|_, v| v.is_usable_stale());
            }
            map.insert(key, entry);
        }
    }

    /// Insert only if no invalidation occurred since `expected_generation` was captured.
    pub fn put_if_generation(&self, key: String, entry: CachedEntry, expected_generation: u64) -> bool {
        let Ok(mut map) = self.entries.write() else {
            return false;
        };
        if self.generation.load(Ordering::Acquire) != expected_generation {
            return false;
        }
        if map.len() > 256 {
            map.retain(|_, v| v.is_usable_stale());
        }
        map.insert(key, entry);
        true
    }

    pub fn invalidate_tag(&self, tag: &str) {
        if let Ok(mut map) = self.entries.write() {
            self.generation.fetch_add(1, Ordering::AcqRel);
            let before = map.len();
            map.retain(|_, v| v.tag != tag);
            if map.len() < before {
                self.invalidations.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    // A mutation or another request may have replaced the entry during the fetch.
    pub fn replace_if_current(&self, key: &str, previous: Instant, fresh: CachedEntry) -> bool {
        let Ok(mut entries) = self.entries.write() else {
            return false;
        };
        let Some(current) = entries.get_mut(key) else {
            return false;
        };
        if current.stored_at != previous {
            return false;
        }
        let changed = current.body != fresh.body;
        *current = fresh;
        changed
    }

    pub fn invalidate_all(&self) {
        if let Ok(mut map) = self.entries.write() {
            self.generation.fetch_add(1, Ordering::AcqRel);
            if !map.is_empty() {
                map.clear();
                self.invalidations.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn len(&self) -> usize {
        self.entries.read().map(|m| m.len()).unwrap_or(0)
    }

    pub async fn try_claim_revalidation(&self, key: &str) -> bool {
        let mut set = self.revalidating.lock().await;
        set.insert(key.to_string())
    }

    pub async fn finish_revalidation(&self, key: &str) {
        let mut set = self.revalidating.lock().await;
        set.remove(key);
    }
}

#[derive(Clone, Copy)]
pub struct SwrPolicy {
    pub tag: &'static str,
    pub fresh_for: Duration,
    pub stale_for: Duration,
}

pub fn policy_for_get(path: &str, query: Option<&str>) -> Option<SwrPolicy> {
    let q = query.unwrap_or("");
    if q.contains("refresh=1") {
        return None;
    }
    match path {
        "/api/bots" => Some(SwrPolicy {
            tag: "bots",
            fresh_for: Duration::from_secs(15),
            stale_for: Duration::from_secs(300),
        }),
        "/api/bots/presence" => Some(SwrPolicy {
            tag: "presence",
            fresh_for: Duration::from_secs(2),
            stale_for: Duration::from_secs(30),
        }),
        "/api/rooms" => Some(SwrPolicy {
            tag: "rooms",
            fresh_for: Duration::from_secs(5),
            stale_for: Duration::from_secs(300),
        }),
        "/api/sessions" if !q.contains("cursor=") && !q.contains("query=") => Some(SwrPolicy {
            tag: "sessions",
            fresh_for: Duration::from_secs(5),
            stale_for: Duration::from_secs(30 * 60),
        }),
        "/api/providers" => Some(SwrPolicy {
            tag: "providers",
            fresh_for: Duration::from_secs(60),
            stale_for: Duration::from_secs(600),
        }),
        "/api/automation" => Some(SwrPolicy {
            tag: "automation",
            fresh_for: Duration::from_secs(10),
            stale_for: Duration::from_secs(300),
        }),
        "/api/pairing" => Some(SwrPolicy {
            tag: "pairing",
            fresh_for: Duration::from_secs(60),
            stale_for: Duration::from_secs(600),
        }),
        _ => None,
    }
}

#[test]
fn recent_sessions_refresh_after_five_seconds_and_expire_after_thirty_minutes() {
    let path = "/api/sessions";
    let policy = policy_for_get(path, Some("limit=50")).unwrap();
    assert_eq!(policy.fresh_for, Duration::from_secs(5));
    assert_eq!(policy.stale_for, Duration::from_secs(30 * 60));
    for query in ["cursor=next", "query=hello", "refresh=1"] {
        assert!(policy_for_get(path, Some(query)).is_none());
    }
    assert!(tags_invalidated_by_mutation("/api/threads/rename").contains(&policy.tag));
}

pub fn tags_invalidated_by_mutation(path: &str) -> &'static [&'static str] {
    if path.starts_with("/api/sessions") || path.starts_with("/api/threads") || path.starts_with("/copilotkit") {
        &["sessions", "presence"]
    } else if path.starts_with("/api/bots") {
        &["bots", "rooms", "presence"]
    } else if path.starts_with("/api/rooms") {
        &["rooms", "presence"]
    } else if path.starts_with("/api/providers") {
        &["providers", "bots"]
    } else if path.starts_with("/api/automation") {
        &["automation"]
    } else if path == "/api/rpc" {
        &["sessions", "rooms", "bots", "automation", "providers"]
    } else {
        &[]
    }
}

pub async fn fetch_upstream_for_cache(
    client: &reqwest::Client,
    upstream_base: &str,
    path_and_query: &str,
    token: &str,
    policy: SwrPolicy,
) -> Result<CachedEntry, String> {
    let url = format!("{}{}", upstream_base, path_and_query);
    let mut req = client.get(&url).timeout(Duration::from_secs(20));
    if !token.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", token));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let content_type = resp
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let body = resp.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("upstream returned {}", status));
    }
    Ok(CachedEntry {
        status,
        content_type,
        body,
        stored_at: Instant::now(),
        fresh_for: policy.fresh_for,
        stale_for: policy.stale_for,
        tag: policy.tag,
    })
}

pub fn spawn_prewarm(
    cache: Arc<SwrEdgeCache>,
    client: reqwest::Client,
    upstream_base: String,
    token: String,
) {
    tokio::spawn(async move {
        let targets = [
            "/api/bots",
            "/api/bots/presence",
            "/api/rooms",
            "/api/sessions",
            "/api/automation",
            "/api/providers",
        ];
        let mut futs = Vec::with_capacity(targets.len());
        for pq in targets {
            let Some(policy) = policy_for_get(pq, None) else {
                continue;
            };
            let cache = cache.clone();
            let client = client.clone();
            let base = upstream_base.clone();
            let tok = token.clone();
            futs.push(tokio::spawn(async move {
                let gen = cache.generation();
                if let Ok(entry) = fetch_upstream_for_cache(&client, &base, pq, &tok, policy).await {
                    cache.put_if_generation(pq.to_string(), entry, gen);
                }
            }));
        }
        for f in futs {
            let _ = f.await;
        }
    });
}

#[cfg(test)]
mod generation_tests {
    use super::*;

    #[test]
    fn late_fetch_never_repopulates_invalidated_entry() {
        let cache = SwrEdgeCache::new();
        let captured = cache.generation();
        cache.invalidate_tag("sessions");
        let stale = CachedEntry {
            status: StatusCode::OK,
            content_type: "application/json".to_string(),
            body: Bytes::from_static(br#"{"sessions":[]}"#),
            stored_at: Instant::now(),
            fresh_for: Duration::from_secs(5),
            stale_for: Duration::from_secs(1800),
            tag: "sessions",
        };
        assert!(!cache.put_if_generation("/api/sessions".to_string(), stale.clone(), captured));
        assert!(cache.get("/api/sessions").is_none());

        let current = cache.generation();
        assert!(cache.put_if_generation("/api/sessions".to_string(), stale, current));
        assert!(cache.get("/api/sessions").is_some());
    }
}
