use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};

#[derive(Clone)]
pub struct WalReader {
    db_path: PathBuf,
}

impl WalReader {
    pub fn new(db_path: PathBuf) -> Self {
        Self { db_path }
    }

    fn open_ro(path: &Path) -> rusqlite::Result<Connection> {
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        conn.execute_batch("PRAGMA query_only = ON; PRAGMA busy_timeout = 2000;")?;
        Ok(conn)
    }

    pub async fn list_sessions(&self, limit: usize, query: Option<String>) -> Result<Value, String> {
        let path = self.db_path.clone();
        let lim = limit.clamp(1, 200) as i64;
        tokio::task::spawn_blocking(move || -> Result<Value, String> {
            if !path.is_file() {
                return Ok(json!({"sessions": [], "next_cursor": null, "offlineFallback": true}));
            }
            let conn = Self::open_ro(&path).map_err(|e| e.to_string())?;
            let q_like = query
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| format!("%{}%", s.to_lowercase()));

            let sql = if q_like.is_some() {
                "SELECT id, title, display_name, model, source, started_at, last_activity_at, message_count, profile_name
                 FROM sessions
                 WHERE coalesce(hidden, 0) = 0 AND coalesce(archived, 0) = 0
                   AND (lower(coalesce(title, '')) LIKE ?1 OR lower(coalesce(display_name, '')) LIKE ?1)
                 ORDER BY coalesce(last_activity_at, started_at, 0) DESC
                 LIMIT ?2"
            } else {
                "SELECT id, title, display_name, model, source, started_at, last_activity_at, message_count, profile_name
                 FROM sessions
                 WHERE coalesce(hidden, 0) = 0 AND coalesce(archived, 0) = 0
                 ORDER BY coalesce(last_activity_at, started_at, 0) DESC
                 LIMIT ?1"
            };

            let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
            let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<Value> {
                let id: String = row.get(0)?;
                let title: Option<String> = row.get(1)?;
                let display_name: Option<String> = row.get(2)?;
                let model: Option<String> = row.get(3)?;
                let source: Option<String> = row.get(4)?;
                let started_at: f64 = row.get::<_, Option<f64>>(5)?.unwrap_or(0.0);
                let last_act: f64 = row.get::<_, Option<f64>>(6)?.unwrap_or(started_at);
                let msg_count: i64 = row.get::<_, Option<i64>>(7)?.unwrap_or(0);
                let profile: Option<String> = row.get(8)?;
                Ok(json!({
                    "id": id,
                    "title": title.or(display_name),
                    "model": model,
                    "source": source,
                    "started_at": started_at,
                    "last_active_at": last_act,
                    "message_count": msg_count,
                    "profile": profile,
                    "running": false,
                }))
            };

            let mut sessions = Vec::new();
            if let Some(ql) = q_like {
                let rows = stmt
                    .query_map(rusqlite::params![ql, lim], map_row)
                    .map_err(|e| e.to_string())?;
                for r in rows.flatten() {
                    sessions.push(r);
                }
            } else {
                let rows = stmt
                    .query_map(rusqlite::params![lim], map_row)
                    .map_err(|e| e.to_string())?;
                for r in rows.flatten() {
                    sessions.push(r);
                }
            }
            Ok(json!({"sessions": sessions, "next_cursor": null, "offlineFallback": true}))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub async fn list_rooms(&self) -> Result<Value, String> {
        let path = self.db_path.clone();
        tokio::task::spawn_blocking(move || -> Result<Value, String> {
            if !path.is_file() {
                return Ok(json!({"rooms": [], "offlineFallback": true}));
            }
            let conn = Self::open_ro(&path).map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare(
                    "SELECT room_id, name, members_json, revision, created_at, updated_at, disbanded_at
                     FROM hosted_rooms
                     ORDER BY coalesce(updated_at, created_at, 0) DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    let room_id: String = row.get(0)?;
                    let name: String = row.get::<_, Option<String>>(1)?.unwrap_or_default();
                    let members_raw: String = row.get::<_, Option<String>>(2)?.unwrap_or_else(|| "[]".into());
                    let revision: i64 = row.get::<_, Option<i64>>(3)?.unwrap_or(0);
                    let created_at: f64 = row.get::<_, Option<f64>>(4)?.unwrap_or(0.0);
                    let updated_at: f64 = row.get::<_, Option<f64>>(5)?.unwrap_or(created_at);
                    let disbanded_at: Option<f64> = row.get(6)?;
                    let members: Vec<Value> = serde_json::from_str::<Vec<Value>>(&members_raw)
                        .unwrap_or_default()
                        .into_iter()
                        .map(|m| shape_member(&m, &room_id))
                        .collect();
                    Ok(json!({
                        "roomId": room_id,
                        "name": name,
                        "members": members,
                        "revision": revision,
                        "createdAt": created_at,
                        "updatedAt": updated_at,
                        "state": if disbanded_at.is_some() { "disbanded" } else { "idle" },
                    }))
                })
                .map_err(|e| e.to_string())?;
            let rooms: Vec<Value> = rows.flatten().collect();
            Ok(json!({"rooms": rooms, "offlineFallback": true}))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub async fn read_session_messages(
        &self,
        session_id: String,
        limit: usize,
        history_cursor: Option<String>,
    ) -> Result<Value, String> {
        let path = self.db_path.clone();
        let lim = limit.clamp(1, 500) as i64;
        tokio::task::spawn_blocking(move || -> Result<Value, String> {
            if !path.is_file() {
                return Err("state.db not found".to_string());
            }
            let before_id = match history_cursor.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(raw) => match raw.parse::<i64>() {
                    Ok(v) => Some(v),
                    Err(_) => {
                        return Ok(json!({
                            "sessionId": session_id,
                            "running": false,
                            "messages": [],
                            "historyCursor": null,
                            "olderHistoryUnavailable": true,
                            "offlineFallback": true,
                        }));
                    }
                },
                None => None,
            };
            let conn = Self::open_ro(&path).map_err(|e| e.to_string())?;
            let fetch_lim = lim + 1;
            let mut fetched: Vec<(i64, Value)> = Vec::new();
            let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<(i64, Value)> {
                let id: i64 = row.get(0)?;
                let role: String = row.get(1)?;
                let content: String = row.get::<_, Option<String>>(2)?.unwrap_or_default();
                let ts: Option<f64> = row.get(3)?;
                Ok((
                    id,
                    json!({
                        "id": format!("wal-{}", id),
                        "rowId": id,
                        "role": role,
                        "content": content,
                        "timestamp": ts,
                    }),
                ))
            };
            if let Some(before) = before_id {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, role, content, timestamp
                         FROM (
                           SELECT id, role, content, timestamp
                           FROM messages
                           WHERE session_id = ?1 AND coalesce(active, 1) = 1
                             AND role IN ('user', 'assistant') AND id < ?2
                           ORDER BY id DESC
                           LIMIT ?3
                         )
                         ORDER BY id ASC",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(rusqlite::params![session_id, before, fetch_lim], map_row)
                    .map_err(|e| e.to_string())?;
                for r in rows.flatten() {
                    fetched.push(r);
                }
            } else {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, role, content, timestamp
                         FROM (
                           SELECT id, role, content, timestamp
                           FROM messages
                           WHERE session_id = ?1 AND coalesce(active, 1) = 1
                             AND role IN ('user', 'assistant')
                           ORDER BY id DESC
                           LIMIT ?2
                         )
                         ORDER BY id ASC",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(rusqlite::params![session_id, fetch_lim], map_row)
                    .map_err(|e| e.to_string())?;
                for r in rows.flatten() {
                    fetched.push(r);
                }
            }
            let has_more = fetched.len() > lim as usize;
            if has_more {
                fetched.remove(0);
            }
            let next_cursor = if has_more {
                fetched.first().map(|(id, _)| id.to_string())
            } else {
                None
            };
            let messages: Vec<Value> = fetched.into_iter().map(|(_, v)| v).collect();
            Ok(json!({
                "sessionId": session_id,
                "running": false,
                "messages": messages,
                "historyCursor": next_cursor,
                "olderHistoryUnavailable": false,
                "offlineFallback": true,
            }))
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

fn color_index(room_id: &str, member_id: &str) -> u32 {
    let mut h: u32 = 2166136261;
    for ch in format!("{}\0{}", room_id, member_id).chars() {
        h ^= ch as u32;
        h = h.wrapping_mul(16777619);
    }
    h % 8
}

fn shape_member(m: &Value, room_id: &str) -> Value {
    let get_s = |k: &str| m.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let member_id = {
        let a = get_s("member_id");
        if !a.is_empty() {
            a
        } else {
            let b = get_s("profile");
            if !b.is_empty() {
                b
            } else {
                get_s("handle")
            }
        }
    };
    let profile = {
        let p = get_s("profile");
        if p.is_empty() { member_id.clone() } else { p }
    };
    let handle = {
        let h = get_s("handle");
        if h.is_empty() { profile.to_lowercase() } else { h }
    };
    let display_name = {
        let d = get_s("display_name");
        if d.is_empty() { handle.clone() } else { d }
    };
    json!({
        "memberId": member_id,
        "profile": profile,
        "handle": handle,
        "displayName": display_name,
        "colorIndex": color_index(room_id, &member_id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn offline_pagination_honors_numeric_cursor_and_flags_opaque_cursor() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("state.db");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(
                "CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL, active INTEGER);",
            )
            .unwrap();
            for i in 1..=5 {
                conn.execute(
                    "INSERT INTO messages (id, session_id, role, content, timestamp, active) VALUES (?1, 's1', 'user', ?2, ?3, 1)",
                    rusqlite::params![i, format!("msg-{i}"), i as f64],
                )
                .unwrap();
            }
        }
        let wal = WalReader::new(db);
        let page1 = wal.read_session_messages("s1".to_string(), 2, None).await.unwrap();
        let msgs1 = page1["messages"].as_array().unwrap();
        assert_eq!(msgs1.len(), 2);
        assert_eq!(msgs1[0]["rowId"], 4);
        assert_eq!(msgs1[1]["rowId"], 5);
        assert_eq!(page1["historyCursor"], "4");
        assert_eq!(page1["olderHistoryUnavailable"], false);

        let page2 = wal
            .read_session_messages("s1".to_string(), 2, Some("4".to_string()))
            .await
            .unwrap();
        let msgs2 = page2["messages"].as_array().unwrap();
        assert_eq!(msgs2.len(), 2);
        assert_eq!(msgs2[0]["rowId"], 2);
        assert_eq!(msgs2[1]["rowId"], 3);
        assert_eq!(page2["historyCursor"], "2");

        let page3 = wal
            .read_session_messages("s1".to_string(), 2, Some("2".to_string()))
            .await
            .unwrap();
        let msgs3 = page3["messages"].as_array().unwrap();
        assert_eq!(msgs3.len(), 1);
        assert_eq!(msgs3[0]["rowId"], 1);
        assert!(page3["historyCursor"].is_null());

        let opaque = wal
            .read_session_messages("s1".to_string(), 2, Some("opaque-gw-token".to_string()))
            .await
            .unwrap();
        assert_eq!(opaque["olderHistoryUnavailable"], true);
        assert_eq!(opaque["messages"].as_array().unwrap().len(), 0);
    }
}
