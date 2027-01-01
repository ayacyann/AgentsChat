//! Durable desktop mirror for `agentschat.rooms.2`.
//! Removes the WebView `localStorage` ~5-10 MB ceiling while preserving
//! instant first-paint reads from the browser mirror.
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

static DB_LOCK: Mutex<()> = Mutex::new(());
const ROOMS_KEY: &str = "agentschat.rooms.2";

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn db_path() -> Result<PathBuf, String> {
    let dir = crate::profile_dir()?;
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建本机会话存储目录".to_owned())?;
    Ok(dir.join("rooms-store.db"))
}

fn open_db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|_| "无法打开本机会话数据库".to_owned())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         CREATE TABLE IF NOT EXISTS kv_store (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );",
    )
    .map_err(|_| "无法初始化本机会话数据库".to_owned())?;
    Ok(conn)
}

fn load_at(path: &Path) -> Result<Option<String>, String> {
    let _guard = DB_LOCK.lock().map_err(|_| "会话数据库锁已失效".to_owned())?;
    if !path.exists() {
        return Ok(None);
    }
    let conn = open_db(path)?;
    conn.query_row(
        "SELECT value FROM kv_store WHERE key = ?1",
        params![ROOMS_KEY],
        |row| row.get(0),
    )
    .optional()
    .map_err(|_| "读取本机会话失败".to_owned())
}

fn save_at(path: &Path, rooms_json: &str) -> Result<(), String> {
    let _guard = DB_LOCK.lock().map_err(|_| "会话数据库锁已失效".to_owned())?;
    let mut conn = open_db(path)?;
    let tx = conn
        .transaction()
        .map_err(|_| "无法开启会话存储事务".to_owned())?;
    tx.execute(
        "INSERT INTO kv_store (key, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![ROOMS_KEY, rooms_json, now_ms()],
    )
    .map_err(|_| "写入本机会话失败".to_owned())?;
    tx.commit().map_err(|_| "提交本机会话事务失败".to_owned())?;
    Ok(())
}

#[tauri::command]
pub async fn rooms_store_load() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let path = db_path()?;
        load_at(&path)
    })
    .await
    .map_err(|_| "读取会话存储任务失败".to_owned())?
}

#[tauri::command]
pub async fn rooms_store_save(rooms_json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = db_path()?;
        save_at(&path, &rooms_json)
    })
    .await
    .map_err(|_| "写入会话存储任务失败".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_large_payload_persist_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("rooms-store.db");
        assert!(load_at(&db).unwrap().is_none());

        save_at(&db, r#"[{"id":"r1","rows":[]}]"#).unwrap();
        assert_eq!(load_at(&db).unwrap().as_deref(), Some(r#"[{"id":"r1","rows":[]}]"#));

        // Exceeds typical 5MB localStorage quota.
        let large_body = "x".repeat(6 * 1024 * 1024);
        let payload = format!(r#"[{{"id":"big","text":"{large_body}"}}]"#);
        save_at(&db, &payload).unwrap();
        let loaded = load_at(&db).unwrap().unwrap();
        assert_eq!(loaded.len(), payload.len());
    }
}
