//! 会话 token 用量：增量解析 claude transcript（~/.claude/projects/{slug}/{session}.jsonl）
//! 里 assistant 消息的 message.usage。文件只增不改，按 offset 续读；同一 message.id
//! 去重（transcript 可能对同一条消息重写多行）。内存态——重启后全量重扫重建。

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::sessions::SessionRecord;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_creation_tokens: u64,
    pub cache_read_tokens: u64,
}

impl SessionUsage {
    fn add(&mut self, other: &SessionUsage) {
        self.input_tokens = self.input_tokens.saturating_add(other.input_tokens);
        self.output_tokens = self.output_tokens.saturating_add(other.output_tokens);
        self.cache_creation_tokens = self.cache_creation_tokens.saturating_add(other.cache_creation_tokens);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(other.cache_read_tokens);
    }

    pub fn total(&self) -> u64 {
        self.input_tokens.saturating_add(self.output_tokens)
            .saturating_add(self.cache_creation_tokens).saturating_add(self.cache_read_tokens)
    }
}

#[derive(Default)]
struct TrackedFile {
    path: Option<PathBuf>,
    offset: u64,
    modified: Option<std::time::SystemTime>,
    created: Option<std::time::SystemTime>,
    last_length: u64,
    seen_message_ids: HashSet<String>,
    usage: SessionUsage,
}

#[derive(Clone, Default)]
pub struct UsageTracker {
    files: Arc<Mutex<HashMap<String, Arc<Mutex<TrackedFile>>>>>,
}

/// claude 的项目目录 slug：把 cwd 里非字母数字字符全部转成 '-'
/// （"C:\example\crewvela" → "C--example-crewvela"）。
fn project_slug(cwd: &str) -> String {
    cwd.chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .collect()
}

/// 推导会话的 transcript 路径；终端会话（无 claude session id）返回 None。
pub fn transcript_path(session: &SessionRecord) -> Option<PathBuf> {
    let root = claude_config_dir()?;
    claude_transcript_path(&root, &session.cwd, &session.claude_session_id)
}

pub(crate) fn claude_config_dir() -> Option<PathBuf> {
    configured_claude_root(std::env::var_os("CLAUDE_CONFIG_DIR"), dirs::home_dir)
}

fn configured_claude_root(
    override_path: Option<std::ffi::OsString>,
    home: impl FnOnce() -> Option<PathBuf>,
) -> Option<PathBuf> {
    override_path.filter(|value| !value.is_empty()).map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".claude")))
}

pub(crate) fn claude_transcript_path(root: &Path, cwd: &str, session_id: &str) -> Option<PathBuf> {
    if session_id.is_empty() || !session_id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')) {
        return None;
    }
    // Windows canonicalize() can store an extended path in the run locator.
    // Claude's project slug is based on the usual drive or UNC path.
    let unc;
    let cwd = if let Some(path) = cwd.strip_prefix(r"\\?\UNC\") {
        unc = format!(r"\\{path}");
        &unc
    } else {
        cwd.strip_prefix(r"\\?\").unwrap_or(cwd)
    };
    Some(root.join("projects").join(project_slug(cwd)).join(format!("{session_id}.jsonl")))
}

/// 从一行 transcript 提取 usage；非 assistant 消息或无 usage 返回 None。
pub(crate) fn parse_usage_line(line: &str) -> Option<(Option<String>, SessionUsage)> {
    // Skip tool payloads, attachments and conversation text without building
    // a second in-memory copy of the entire JSON tree.
    #[derive(Deserialize)]
    struct Entry {
        r#type: String,
        message: Message,
    }
    #[derive(Deserialize)]
    struct Message {
        id: Option<String>,
        usage: serde_json::Value,
    }
    let entry: Entry = serde_json::from_str(line).ok()?;
    if entry.r#type != "assistant" || !entry.message.usage.is_object() {
        return None;
    }
    let Message { id: message_id, usage } = entry.message;
    let number = |key: &str| usage.get(key).and_then(|v| v.as_u64()).unwrap_or(0);
    Some((
        message_id,
        SessionUsage {
            input_tokens: number("input_tokens"),
            output_tokens: number("output_tokens"),
            cache_creation_tokens: number("cache_creation_input_tokens"),
            cache_read_tokens: number("cache_read_input_tokens"),
        },
    ))
}

/// 从 tracked.offset 续读文件，累计新出现的 usage。最后一行没写完（进程正在写）
/// 时不消费，留到下轮；文件被截断/重建（长度 < offset）时重置从头扫。
fn consume_increment(path: &std::path::Path, tracked: &mut TrackedFile) {
    if tracked.path.as_deref() != Some(path) {
        *tracked = TrackedFile { path: Some(path.to_path_buf()), ..TrackedFile::default() };
    }
    let Ok(file) = std::fs::File::open(path) else {
        return;
    };
    let Ok(metadata) = file.metadata() else { return };
    let length = metadata.len();
    let modified = metadata.modified().ok();
    let created = metadata.created().ok();
    if length < tracked.last_length
        || (length == tracked.last_length && modified != tracked.modified)
        || (tracked.created.is_some() && created != tracked.created)
    {
        tracked.offset = 0;
        tracked.seen_message_ids.clear();
        tracked.usage = SessionUsage::default();
    }
    let unchanged = length == tracked.last_length && modified.is_some() && modified == tracked.modified
        && created == tracked.created;
    tracked.created = created;
    tracked.modified = modified;
    tracked.last_length = length;
    if length == tracked.offset || unchanged {
        return;
    }
    let mut file = file;
    if file.seek(SeekFrom::Start(tracked.offset)).is_err() {
        tracked.modified = None;
        return;
    }
    // Limit this pass to the observed length even if the CLI keeps appending.
    let mut reader = std::io::BufReader::new(file.take(length - tracked.offset));
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) => break,
            Ok(n) => {
                if !line.ends_with(b"\n") {
                    break;
                }
                tracked.offset += n as u64;
                if let Some((message_id, usage)) = std::str::from_utf8(&line).ok().and_then(parse_usage_line) {
                    let fresh = message_id.is_none_or(|id| tracked.seen_message_ids.insert(id));
                    if fresh {
                        tracked.usage.add(&usage);
                    }
                }
            }
            Err(_) => {
                tracked.modified = None;
                break;
            }
        }
    }
}

impl UsageTracker {
    /// 读取某个会话 transcript 的增量并返回累计用量；文件不存在/读失败返回当前累计。
    pub fn usage_for(&self, session: &SessionRecord) -> SessionUsage {
        let Some(path) = transcript_path(session) else {
            self.drop_session(&session.id);
            return SessionUsage::default();
        };
        // Disk I/O for one transcript must not hold the registry lock and stall
        // unrelated sessions, including deletion and telemetry refreshes.
        let tracked = self.files.lock().unwrap().entry(session.id.clone())
            .or_insert_with(|| Arc::new(Mutex::new(TrackedFile::default()))).clone();
        let mut tracked = tracked.lock().unwrap();
        consume_increment(&path, &mut tracked);
        tracked.usage.clone()
    }

    /// 批量刷新一批会话的用量（前端低频轮询用）。
    pub fn usage_batch(&self, sessions: &[SessionRecord]) -> HashMap<String, SessionUsage> {
        let mut result = HashMap::new();
        for session in sessions {
            let usage = self.usage_for(session);
            if usage.total() > 0 {
                result.insert(session.id.clone(), usage);
            }
        }
        result
    }

    /// 会话删除后清理跟踪状态（内存态，不删会泄漏）。
    pub fn drop_session(&self, session_id: &str) {
        self.files.lock().unwrap().remove(session_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_usage_switching_transcript_resets_cursor_and_totals() {
        let root = std::env::temp_dir().join(format!("crewvela-usage-switch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let first = root.join("first.jsonl");
        let second = root.join("second.jsonl");
        std::fs::write(&first, "{\"type\":\"assistant\",\"message\":{\"id\":\"m1\",\"usage\":{\"input_tokens\":10}}}\n").unwrap();
        std::fs::write(&second, "{\"type\":\"assistant\",\"message\":{\"id\":\"m2\",\"usage\":{\"input_tokens\":90}}}\n").unwrap();
        let mut tracked = TrackedFile::default();
        consume_increment(&first, &mut tracked);
        assert_eq!(tracked.usage.input_tokens, 10);
        consume_increment(&second, &mut tracked);
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(tracked.usage.input_tokens, 90, "a runtime/session switch must not reuse another transcript's cursor");
    }

    #[test]
    fn slug_matches_claude_projects_dir_shape() {
        assert_eq!(
            project_slug("C:\\example\\crewvela"),
            "C--example-crewvela"
        );
        assert_eq!(project_slug("/home/user/demo"), "-home-user-demo");
    }

    #[test]
    fn claude_config_override_is_used_even_without_a_default_home() {
        assert_eq!(configured_claude_root(Some("custom".into()), || None), Some(PathBuf::from("custom")));
        assert_eq!(configured_claude_root(Some("".into()), || Some("home".into())),
            Some(Path::new("home").join(".claude")));
    }

    #[test]
    fn claude_run_transcript_handles_windows_extended_paths_and_rejects_path_ids() {
        let root = Path::new(".claude");
        assert_eq!(
            claude_transcript_path(root, r"\\?\C:\example\crewvela", "session-a"),
            claude_transcript_path(root, r"C:\example\crewvela", "session-a"),
        );
        assert_eq!(
            claude_transcript_path(root, r"\\?\UNC\server\share\crewvela", "session-a"),
            claude_transcript_path(root, r"\\server\share\crewvela", "session-a"),
        );
        assert!(claude_transcript_path(root, "C:/example", "../other").is_none());
    }

    #[test]
    fn parse_usage_line_extracts_assistant_usage() {
        let line = r#"{"type":"assistant","message":{"id":"msg_1","usage":{"input_tokens":10,"output_tokens":20,"cache_creation_input_tokens":5,"cache_read_input_tokens":3}}}"#;
        let (id, usage) = parse_usage_line(line).unwrap();
        assert_eq!(id.as_deref(), Some("msg_1"));
        assert_eq!(usage.input_tokens, 10);
        assert_eq!(usage.output_tokens, 20);
        assert_eq!(usage.cache_creation_tokens, 5);
        assert_eq!(usage.cache_read_tokens, 3);

        assert!(parse_usage_line(r#"{"type":"user","message":{"content":"hi"}}"#).is_none());
        assert!(parse_usage_line("not json").is_none());
    }

    #[test]
    fn increment_reads_new_lines_and_dedupes_message_ids() {
        let root = std::env::temp_dir().join(format!("crewvela-usage-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("session.jsonl");
        std::fs::write(
            &path,
            concat!(
                "{\"type\":\"assistant\",\"message\":{\"id\":\"m1\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}}\n",
                "{\"type\":\"user\",\"message\":{\"content\":\"hi\"}}\n"
            ),
        )
        .unwrap();

        let mut tracked = TrackedFile::default();
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.total(), 15);
        // 无新增时再读不变。
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.total(), 15);

        // 追加：同 id 重复行去重，新行累计。
        use std::io::Write as _;
        let mut file = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        writeln!(file, "{}", "{\"type\":\"assistant\",\"message\":{\"id\":\"m1\",\"usage\":{\"input_tokens\":10,\"output_tokens\":5}}}").unwrap();
        writeln!(file, "{}", "{\"type\":\"assistant\",\"message\":{\"id\":\"m2\",\"usage\":{\"input_tokens\":7,\"output_tokens\":3}}}").unwrap();
        // 模拟进程写了半行：不完整行不应被消费。
        write!(
            file,
            "{}",
            "{\"type\":\"assistant\",\"message\":{\"id\":\"m3\""
        )
        .unwrap();
        drop(file);

        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.input_tokens, 17);
        assert_eq!(tracked.usage.output_tokens, 8);

        // 半行补齐后能被读上。
        let mut file = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        writeln!(
            file,
            "{}",
            ",\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}}"
        )
        .unwrap();
        drop(file);
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.input_tokens, 18);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn increment_recovers_after_invalid_bytes_and_same_length_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage.jsonl");
        let entry = |n: u64| format!("{{\"type\":\"assistant\",\"message\":{{\"id\":\"same\",\"usage\":{{\"input_tokens\":{n}}}}}}}\n");
        let write = |n| std::fs::write(&path, [b"\xff\n".as_slice(), entry(n).as_bytes()].concat()).unwrap();
        write(42);
        let mut tracked = TrackedFile::default();
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.total(), 42);
        write(87);
        std::fs::File::options().write(true).open(&path).unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000)).unwrap();
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.total(), 87);
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.total(), 87);
    }

    #[test]
    fn truncated_file_resets_and_rescans() {
        let root =
            std::env::temp_dir().join(format!("crewvela-usage-reset-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("session.jsonl");
        std::fs::write(
            &path,
            "{\"type\":\"assistant\",\"message\":{\"id\":\"m1\",\"usage\":{\"input_tokens\":100,\"output_tokens\":1}}}\n",
        )
        .unwrap();

        let mut tracked = TrackedFile::default();
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.input_tokens, 100);

        // 文件被重建成更短的新内容：重置并从头扫。
        std::fs::write(
            &path,
            "{\"type\":\"assistant\",\"message\":{\"id\":\"m9\",\"usage\":{\"input_tokens\":2,\"output_tokens\":2}}}\n",
        )
        .unwrap();
        consume_increment(&path, &mut tracked);
        assert_eq!(tracked.usage.input_tokens, 2);
        assert_eq!(tracked.usage.output_tokens, 2);

        let _ = std::fs::remove_dir_all(&root);
    }
}
