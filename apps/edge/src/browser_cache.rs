use std::collections::HashMap;
use std::sync::RwLock;
use std::time::{Duration, Instant};

use bytes::Bytes;

#[derive(Clone)]
pub struct CachedBrowserFrame {
    pub etag: String,
    pub seq: String,
    pub content_type: String,
    pub body: Bytes,
    pub stored_at: Instant,
}

pub struct BrowserFrameCache {
    frames: RwLock<HashMap<String, CachedBrowserFrame>>,
}

impl BrowserFrameCache {
    pub fn new() -> Self {
        Self {
            frames: RwLock::new(HashMap::new()),
        }
    }

    pub fn get_fresh(&self, key: &str, max_age: Duration) -> Option<CachedBrowserFrame> {
        let guard = self.frames.read().ok()?;
        let item = guard.get(key)?;
        if item.stored_at.elapsed() <= max_age {
            Some(item.clone())
        } else {
            None
        }
    }

    pub fn put(&self, key: String, frame: CachedBrowserFrame) {
        if let Ok(mut map) = self.frames.write() {
            if map.len() > 64 {
                map.retain(|_, v| v.stored_at.elapsed() < Duration::from_secs(60));
            }
            map.insert(key, frame);
        }
    }

    pub fn len(&self) -> usize {
        self.frames.read().map(|m| m.len()).unwrap_or(0)
    }
}
