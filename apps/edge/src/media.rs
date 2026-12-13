use std::collections::HashMap;
use std::env;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderMap, HeaderValue, Request, StatusCode};
use axum::response::{IntoResponse, Json, Response};
use base64::Engine;
use percent_encoding::percent_decode_str;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::config::{user_home_dir, EdgeConfig};
use crate::proxy::proxy_to_upstream;
use crate::AppState;

const UPLOAD_TTL_SECS: u64 = 3600;

struct RegistryCache {
    mtime: Option<SystemTime>,
    entries: HashMap<String, PathBuf>,
}

pub struct MediaService {
    registry_path: PathBuf,
    cache_dir: PathBuf,
    upload_dir: PathBuf,
    registry: RwLock<RegistryCache>,
    webp_locks: std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl MediaService {
    pub fn new(cfg: &EdgeConfig) -> Self {
        let _ = fs::create_dir_all(&cfg.upload_dir);
        Self {
            registry_path: cfg.companion_dir.join("media-registry.json"),
            cache_dir: cfg.companion_dir.join("media-cache"),
            upload_dir: cfg.upload_dir.clone(),
            registry: RwLock::new(RegistryCache {
                mtime: None,
                entries: HashMap::new(),
            }),
            webp_locks: std::sync::Mutex::new(HashMap::new()),
        }
    }

    pub fn resolve(&self, media_id: &str) -> Option<PathBuf> {
        self.reload_if_changed();
        let path = {
            let guard = self.registry.read().ok()?;
            guard.entries.get(media_id).cloned()?
        };
        if self.is_allowed_path(&path) {
            Some(path)
        } else {
            None
        }
    }

    fn reload_if_changed(&self) {
        let meta = match fs::metadata(&self.registry_path) {
            Ok(m) => m,
            Err(_) => return,
        };
        let mtime = meta.modified().ok();
        {
            if let Ok(guard) = self.registry.read() {
                if guard.mtime == mtime && mtime.is_some() {
                    return;
                }
            }
        }
        let Ok(raw) = fs::read_to_string(&self.registry_path) else {
            return;
        };
        let Ok(val) = serde_json::from_str::<Value>(&raw) else {
            return;
        };
        let mut entries = HashMap::new();
        if let Some(obj) = val.as_object() {
            for (mid, info) in obj {
                let path_str = info
                    .as_str()
                    .or_else(|| info.get("path").and_then(|v| v.as_str()));
                if let Some(p) = path_str {
                    entries.insert(mid.clone(), PathBuf::from(p));
                }
            }
        } else if let Some(arr) = val.as_array() {
            // Legacy bridge shape: JSON array of [id, info] pairs.
            for pair in arr {
                if let Some(pair_arr) = pair.as_array() {
                    if pair_arr.len() == 2 {
                        if let Some(mid) = pair_arr[0].as_str() {
                            let info = &pair_arr[1];
                            let path_str = info
                                .as_str()
                                .or_else(|| info.get("path").and_then(|v| v.as_str()));
                            if let Some(p) = path_str {
                                entries.insert(mid.to_string(), PathBuf::from(p));
                            }
                        }
                    }
                }
            }
        } else {
            return;
        }
        if let Ok(mut guard) = self.registry.write() {
            guard.mtime = mtime;
            guard.entries = entries;
        }
    }

    fn is_allowed_path(&self, path: &Path) -> bool {
        // Default-allow with a credential/system denylist, mirroring Python's
        // routes_media.is_allowed_media_path (itself mirroring the legacy bridge).
        let Ok(resolved) = fs::canonicalize(path) else {
            return false;
        };
        let Ok(meta) = fs::metadata(&resolved) else {
            return false;
        };
        if !meta.is_file() || meta.len() > 100 * 1024 * 1024 {
            return false;
        }
        let name = resolved
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if name == ".env" || name == ".envrc" || name.starts_with(".env.") || name.starts_with(".env-") {
            return false;
        }
        let s = resolved.to_string_lossy().replace('\\', "/");
        for pfx in ["/etc/", "/proc/", "/sys/", "/dev/", "/root/", "/boot/", "/var/log/", "/var/lib/", "/var/run/"] {
            if s.starts_with(pfx) || s == pfx.trim_end_matches('/') {
                return false;
            }
        }
        if s.len() > 2 && s.as_bytes()[1] == b':' && s[2..].to_ascii_lowercase().starts_with(":/windows/") {
            return false;
        }
        let home = user_home_dir();
        for sub in [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config", ".azure", ".gcloud", "Library/Keychains"] {
            if resolved.starts_with(home.join(sub)) {
                return false;
            }
        }
        // Companion data dir holds bridge.json/transcripts: denied except workspace + media cache.
        let companion = self.registry_path.parent().map(|p| p.to_path_buf()).unwrap_or_default();
        if resolved.starts_with(companion.join("workspace")) || resolved.starts_with(companion.join("media-cache")) {
            return true;
        }
        if resolved.starts_with(&companion) {
            return false;
        }
        const CRED_FILES: &[&str] = &[
            ".env", ".op.env", "auth.json", "auth.lock", "credentials", "config.yaml",
            ".anthropic_oauth.json", "google_token.json", "google_client_secret.json",
            "google_oauth_pending.json", "webhook_subscriptions.json", "bws_cache.json",
            "bws_cache.enc.json", "op_cache.json", "photon-sidecar.json",
            "state.db", "state.db-wal", "state.db-shm", "state.db-journal",
            "kanban.db", "kanban.db-wal", "kanban.db-shm", "kanban.db-journal",
        ];
        const CRED_DIRS: &[&str] = &["mcp-tokens", "vault", "secrets", "pairing", "backend_migration", "webapp", "sessions", "browser-profile"];
        const CACHE_SUBS: &[&str] = &["images", "audio", "videos", "documents", "screenshots", "generated", "image_cache", "audio_cache", "video_cache", "document_cache", "browser_screenshots"];
        let mut roots: Vec<PathBuf> = Vec::new();
        if let Ok(la) = env::var("LOCALAPPDATA") {
            roots.push(PathBuf::from(la).join("hermes"));
        }
        if let Ok(hh) = env::var("HERMES_HOME") {
            roots.push(PathBuf::from(hh));
        }
        roots.push(home.join(".hermes"));
        for root in roots {
            let Ok(canon_root) = fs::canonicalize(&root) else { continue };
            if !resolved.starts_with(&canon_root) {
                continue;
            }
            let Ok(rel) = resolved.strip_prefix(&canon_root) else { continue };
            let comps: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
            if comps.is_empty() || comps[0] == "home" {
                return false;
            }
            if comps.len() >= 2 && comps[0] == "cache" && CACHE_SUBS.contains(&comps[1].as_str()) {
                return true;
            }
            if CRED_DIRS.contains(&comps[0].as_str()) || CRED_FILES.contains(&comps[0].as_str()) {
                return false;
            }
            if comps.len() >= 2 {
                let two = format!("{}/{}", comps[0], comps[1]);
                if ["auth/google_oauth.json", "cache/bws_cache.json", "cache/bws_cache.enc.json", "cache/op_cache.json", "runtime/photon-sidecar.json", "whatsapp/session", "matrix/store"].contains(&two.as_str()) {
                    return false;
                }
            }
            if comps.len() >= 3 && comps[0] == "platforms" && ["session", "store", "pairing"].contains(&comps[2].as_str()) {
                return false;
            }
            if comps[0] == "profiles" && comps.len() >= 2 {
                // Credential stores at any depth inside a profile, mirroring the bridge's
                // per-profile denied-path enumeration (not just the first component).
                for c in &comps[1..] {
                    if CRED_FILES.contains(&c.as_str()) || CRED_DIRS.contains(&c.as_str()) {
                        return false;
                    }
                }
                for w in comps[1..].windows(2) {
                    let two = format!("{}/{}", w[0], w[1]);
                    if ["auth/google_oauth.json", "cache/bws_cache.json", "cache/bws_cache.enc.json", "cache/op_cache.json", "runtime/photon-sidecar.json", "whatsapp/session", "matrix/store"].contains(&two.as_str()) {
                        return false;
                    }
                }
            }
            return true;
        }
        true
    }

    pub async fn lossless_webp(&self, src: &Path) -> Option<PathBuf> {
        let ext = src
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "png" | "bmp" | "tiff" | "tif") {
            return None;
        }
        let st = tokio::fs::metadata(src).await.ok()?;
        let src_len = st.len();
        let mtime_ns = st
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mut hasher = Sha256::new();
        hasher.update(format!("{}|{}|{}", src.display(), src_len, mtime_ns).as_bytes());
        let key = format!("{:x}", hasher.finalize())[..20].to_string();
        let cached = self.cache_dir.join(format!("{}.lossless.webp", key));
        if let Ok(cm) = tokio::fs::metadata(&cached).await {
            if cm.is_file() && cm.len() > 0 {
                return Some(cached);
            }
        }
        let key_lock = {
            let mut map = self.webp_locks.lock().ok()?;
            map.entry(key.clone())
                .or_insert_with(|| Arc::new(Mutex::new(())))
                .clone()
        };
        let _guard = key_lock.lock().await;
        if let Ok(cm) = tokio::fs::metadata(&cached).await {
            if cm.is_file() && cm.len() > 0 {
                return Some(cached);
            }
        }
        let src_owned = src.to_path_buf();
        let cache_dir = self.cache_dir.clone();
        let cached_owned = cached.clone();
        let ok = tokio::task::spawn_blocking(move || -> bool {
            if fs::create_dir_all(&cache_dir).is_err() {
                return false;
            }
            let Ok(img) = image::open(&src_owned) else {
                return false;
            };
            let tmp = cache_dir.join(format!("{}.{}.tmp.webp", key, Uuid::new_v4().simple()));
            let res = img.save_with_format(&tmp, image::ImageFormat::WebP);
            if res.is_ok() {
                if let Ok(tm) = fs::metadata(&tmp) {
                    if tm.len() > 0 && tm.len() < src_len {
                        if fs::rename(&tmp, &cached_owned).is_ok() {
                            return true;
                        }
                    }
                }
            }
            let _ = fs::remove_file(&tmp);
            false
        })
        .await
        .unwrap_or(false);
        if ok {
            Some(cached)
        } else {
            None
        }
    }

    pub async fn store_upload(&self, raw_b64: String, name: String, mime_type: String) -> Result<(String, usize), String> {
        let upload_dir = self.upload_dir.clone();
        tokio::task::spawn_blocking(move || {
            let raw = base64::engine::general_purpose::STANDARD
                .decode(raw_b64.trim())
                .map_err(|e| format!("invalid base64: {}", e))?;
            if raw.is_empty() {
                return Err("empty upload".to_string());
            }
            fs::create_dir_all(&upload_dir).map_err(|e| e.to_string())?;
            let uid = Uuid::new_v4().to_string();
            let bin_path = upload_dir.join(&uid);
            let meta_path = upload_dir.join(format!("{}.meta.json", uid));
            fs::write(&bin_path, &raw).map_err(|e| e.to_string())?;
            let now_secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs_f64())
                .unwrap_or(0.0);
            let meta = json!({
                "name": name,
                "mimeType": mime_type,
                "size": raw.len(),
                "at": now_secs,
            });
            fs::write(&meta_path, meta.to_string()).map_err(|e| e.to_string())?;
            sweep_stale_uploads(&upload_dir);
            Ok((uid, raw.len()))
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

fn is_uuid_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| {
            if [8usize, 13, 18, 23].contains(&i) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

fn sweep_stale_uploads(dir: &Path) {
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return;
    };
    let cutoff = now.as_secs().saturating_sub(UPLOAD_TTL_SECS);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let fname = entry.file_name().to_string_lossy().to_string();
        // Only sweep files this store owns: bare uuids and their .meta.json sidecars.
        let stem = fname.strip_suffix(".meta.json").unwrap_or(&fname);
        if !is_uuid_shape(stem) {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if let Ok(mod_t) = meta.modified().and_then(|t| t.duration_since(UNIX_EPOCH).map_err(|_| std::io::Error::other("clock"))) {
                if mod_t.as_secs() < cutoff {
                    let _ = fs::remove_file(&path);
                }
            }
        }
    }
}


fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "webp" => "image/webp",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "avif" => "image/avif",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "opus" => "audio/opus",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc" => "application/msword",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls" => "application/vnd.ms-excel",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "csv" => "text/csv",
        "txt" | "log" | "md" => "text/plain; charset=utf-8",
        "json" => "application/json",
        "yaml" | "yml" => "application/yaml",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "tar" => "application/x-tar",
        "gz" => "application/gzip",
        "7z" => "application/x-7z-compressed",
        "rar" => "application/vnd.rar",
        "py" | "ts" | "tsx" | "js" | "jsx" | "rs" | "kt" | "swift" | "cs" | "go" | "c" | "cpp" | "h" | "java" | "rb" | "sh" | "ps1" | "html" | "css" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

pub async fn serve_media_handler(
    State(state): State<Arc<AppState>>,
    AxumPath(raw_id): AxumPath<String>,
    req: Request<Body>,
) -> Response {
    let media_id = percent_decode_str(&raw_id)
        .decode_utf8_lossy()
        .trim()
        .to_string();
    if media_id.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "missing media id"}))).into_response();
    }
    // Room attachments (`rm_<room>__<att>`) stay owned by Python's hosted-room store.
    if media_id.starts_with("rm_") {
        return proxy_to_upstream(state, req).await;
    }

    let Some(orig_path) = state.media.resolve(&media_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({"error": "media not found"}))).into_response();
    };

    let accept = req
        .headers()
        .get(header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let has_range = req.headers().get(header::RANGE).is_some();
    // Never slice a transcoded WebP for a Range request.
    let serve_path = if accept.contains("image/webp") && !has_range {
        state
            .media
            .lossless_webp(&orig_path)
            .await
            .unwrap_or_else(|| orig_path.clone())
    } else {
        orig_path.clone()
    };

    let Ok(meta) = tokio::fs::metadata(&serve_path).await else {
        return (StatusCode::NOT_FOUND, Json(json!({"error": "media not found"}))).into_response();
    };
    let size = meta.len();
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let etag = format!("\"m-{}-{}-{}\"", media_id, size, mtime_ns);
    if req
        .headers()
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        == Some(etag.as_str())
    {
        let mut hdrs = HeaderMap::new();
        if let Ok(v) = HeaderValue::from_str(&etag) {
            hdrs.insert(header::ETAG, v);
        }
        hdrs.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-cache"),
        );
        hdrs.insert(header::VARY, HeaderValue::from_static("Accept"));
        return (StatusCode::NOT_MODIFIED, hdrs).into_response();
    }

    let mime = mime_for(&serve_path);
    let filename = orig_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file")
        .replace('"', "_");
    let mut hdrs = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(&etag) {
        hdrs.insert(header::ETAG, v);
    }
    // Ids are stable per path while content can change: revalidate every time
    // (the ETag carries size+mtime so unchanged fetches are cheap 304s).
    hdrs.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    hdrs.insert(header::VARY, HeaderValue::from_static("Accept"));
    hdrs.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    hdrs.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    if let Ok(v) = HeaderValue::from_str(&format!("inline; filename=\"{}\"", filename)) {
        hdrs.insert(header::CONTENT_DISPOSITION, v);
    }

    if let Some(range_str) = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("bytes="))
    {
        if size > 0 {
            let spec = range_str.split(',').next().unwrap_or("").trim();
            let mut parts = spec.splitn(2, '-');
            let p0 = parts.next().unwrap_or("").trim();
            let p1 = parts.next().unwrap_or("").trim();
            // Suffix range `bytes=-500` means the last 500 bytes.
            let parsed: Option<(u64, u64)> = if p0.is_empty() {
                p1.parse::<u64>().ok().map(|tail| (size.saturating_sub(tail), size - 1))
            } else {
                match (p0.parse::<u64>(), if p1.is_empty() { Ok(size - 1) } else { p1.parse::<u64>() }) {
                    (Ok(st), Ok(en)) => Some((st, en)),
                    _ => None,
                }
            };
            if let Some((raw_start, raw_end)) = parsed {
                if raw_start >= size {
                    if let Ok(v) = HeaderValue::from_str(&format!("bytes */{}", size)) {
                        hdrs.insert(header::CONTENT_RANGE, v);
                    }
                    return (StatusCode::RANGE_NOT_SATISFIABLE, hdrs).into_response();
                }
                let start = raw_start.min(size - 1);
                let end = raw_end.max(start).min(size - 1);
                let len = (end - start + 1) as usize;
                let sp = serve_path.clone();
                if let Ok(Ok(buf)) = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<u8>> {
                    let mut f = File::open(&sp)?;
                    f.seek(SeekFrom::Start(start))?;
                    let mut out = vec![0u8; len];
                    f.read_exact(&mut out)?;
                    Ok(out)
                })
                .await
                {
                    if let Ok(v) = HeaderValue::from_str(&format!("bytes {}-{}/{}", start, end, size)) {
                        hdrs.insert(header::CONTENT_RANGE, v);
                    }
                    return (StatusCode::PARTIAL_CONTENT, hdrs, buf).into_response();
                }
            }
        }
    }

    match tokio::fs::read(&serve_path).await {
        Ok(data) => (StatusCode::OK, hdrs, data).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, Json(json!({"error": "media read failed"}))).into_response(),
    }
}

#[derive(Deserialize)]
pub struct UploadPayload {
    pub base64: Option<String>,
    pub name: Option<String>,
    #[serde(rename = "mimeType")]
    pub mime_type: Option<String>,
}

pub async fn upload_handler(
    State(state): State<Arc<AppState>>,
    Json(body): Json<UploadPayload>,
) -> Response {
    let raw_b64 = body.base64.unwrap_or_default();
    let name: String = body
        .name
        .unwrap_or_else(|| "file".to_string())
        .chars()
        .take(200)
        .collect();
    let mime: String = body
        .mime_type
        .unwrap_or_else(|| "application/octet-stream".to_string())
        .chars()
        .take(120)
        .collect();
    match state.media.store_upload(raw_b64, name, mime).await {
        Ok((uid, size)) => (StatusCode::OK, Json(json!({"id": uid, "size": size}))).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(json!({"error": err}))).into_response(),
    }
}
