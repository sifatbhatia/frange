use std::env;
use std::fs;
use std::path::PathBuf;
use subtle::ConstantTimeEq;

#[derive(Clone, Debug)]
pub struct EdgeConfig {
    pub host: String,
    pub port: u16,
    pub upstream_base: String,
    pub token: String,
    pub companion_dir: PathBuf,
    pub hermes_home: PathBuf,
    pub state_db_path: PathBuf,
    pub upload_dir: PathBuf,
}

impl EdgeConfig {
    pub fn from_env() -> Self {
        let host = env::var("HERMES_EDGE_HOST")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "0.0.0.0".to_string());
        let port = env::var("HERMES_EDGE_PORT")
            .ok()
            .and_then(|s| s.trim().parse::<u16>().ok())
            .unwrap_or(8787);
        let upstream_base = env::var("HERMES_EDGE_UPSTREAM")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:8788".to_string())
            .trim_end_matches('/')
            .to_string();

        let home_dir = user_home_dir();
        let companion_dir = env::var("HERMES_COMPANION_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home_dir.join(".hermes-companion"));

        let hermes_home = env::var("HERMES_HOME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                if let Ok(local_app) = env::var("LOCALAPPDATA") {
                    let win_default = PathBuf::from(local_app).join("hermes");
                    if win_default.is_dir() {
                        return win_default;
                    }
                }
                home_dir.join(".hermes")
            });

        let state_db_path = hermes_home.join("state.db");
        let upload_dir = env::temp_dir().join("hermes-companion-uploads");
        let token = load_token(&companion_dir);

        Self {
            host,
            port,
            upstream_base,
            token,
            companion_dir,
            hermes_home,
            state_db_path,
            upload_dir,
        }
    }

    pub fn token_matches(&self, auth_header: Option<&str>, query_token: Option<&str>) -> bool {
        if self.token.is_empty() {
            return false;
        }
        let want_bearer = format!("Bearer {}", self.token);
        if let Some(hdr) = auth_header {
            if constant_time_eq(hdr.as_bytes(), want_bearer.as_bytes()) {
                return true;
            }
        }
        if let Some(qt) = query_token {
            if constant_time_eq(qt.as_bytes(), self.token.as_bytes()) {
                return true;
            }
        }
        false
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

pub fn user_home_dir() -> PathBuf {
    env::var("USERPROFILE")
        .or_else(|_| env::var("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn load_token(companion_dir: &PathBuf) -> String {
    if let Ok(env_tok) = env::var("HERMES_FRANGE_TOKEN") {
        let trimmed = env_tok.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let cfg_path = companion_dir.join("bridge.json");
    if let Ok(raw) = fs::read_to_string(&cfg_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(tok) = val.get("token").and_then(|v| v.as_str()) {
                let trimmed = tok.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
    }
    String::new()
}
