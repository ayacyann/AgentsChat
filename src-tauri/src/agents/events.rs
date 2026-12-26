//! Only explicitly public assistant fields enter a live preview. CLI output
//! also contains prompts, tool arguments, telemetry, paths and diagnostics.
use crate::live::Live;
use serde_json::Value;
use std::{fs::File, io::Read, path::Path};

pub struct Tail<'a> {
    file: File,
    pending: Vec<u8>,
    engine: &'a str,
    live: &'a Live,
}
impl<'a> Tail<'a> {
    pub fn open(path: &Path, engine: &'a str, live: &'a Live) -> Option<Self> {
        Some(Self {
            file: File::open(path).ok()?,
            pending: vec![],
            engine,
            live,
        })
    }
    pub fn poll(&mut self, exited: bool) {
        // The final parser uses the independent capture. A partial record or
        // a preview read error can never fail or approve a job.
        let before = self.pending.len();
        let _ = (&mut self.file)
            .take(16 * 1024 * 1024)
            .read_to_end(&mut self.pending);
        if self.pending.len() > before {
            self.live.activity();
        }
        let mut consumed = 0;
        for (offset, byte) in self.pending[before..].iter().enumerate() {
            if *byte == b'\n' {
                let end = before + offset;
                event(self.engine, &self.pending[consumed..end], self.live);
                consumed = end + 1;
            }
        }
        if exited {
            event(self.engine, &self.pending[consumed..], self.live);
            self.pending.clear();
        } else if consumed > 0 {
            self.pending.drain(..consumed);
        }
    }
}

fn event(engine: &str, line: &[u8], live: &Live) {
    let Ok(value) = serde_json::from_slice::<Value>(line) else {
        return;
    };
    live.measure(|m| m.client(engine, &value));
    let kind = value["type"].as_str().unwrap_or_default();
    let text = |v: &Value| {
        if let Some(part) = v.as_str() {
            live.delta(part);
        }
    };
    let full = |v: &Value| {
        if let Some(part) = v.as_str() {
            live.replace(part);
        }
    };
    let started = "客户端开始处理请求";
    let tool = "客户端报告工具活动";
    match engine {
        "codex" | "trae" | "perplexity" => match kind {
            "turn.started" => live.note(started),
            "item.completed" | "item.started" => {
                let item = &value["item"];
                match item["type"].as_str() {
                    Some("agent_message") if kind == "item.completed" => text(&item["text"]),
                    Some("command_execution" | "mcp_tool_call" | "web_search" | "file_change") => {
                        live.note(tool)
                    }
                    _ => (),
                }
            }
            "response.reasoning_summary_text.delta" => {
                if let Some(s) = value["delta"].as_str() {
                    live.summary(s);
                }
            }
            _ => (),
        },
        "dsh" => match kind {
            "status" if value["phase"] == "step_start" => live.note("客户端开始执行步骤"),
            "text" => full(&value["text"]),
            "final" if value["reason"]["kind"] == "completed" => full(&value["text"]),
            "tool_start" | "tool_end" => live.note(tool),
            _ => (),
        },
        "antigravity" => {
            let step = &value["step_update"];
            if value["event"] == "init" {
                live.note(started);
            }
            if value["event"] == "step_update" && step["step_type"] == "agent_response" {
                text(&step["text_delta"]);
            }
        }
        "minimax" if value["item"]["type"] == "agent_message" => match kind {
            "item.started" | "item.updated" => text(&value["item"]["contentDelta"]),
            "item.completed" => full(&value["item"]["content"]),
            _ => (),
        },
        "claude" | "qwen" | "workbuddy" | "cursor" => {
            if !value["parent_tool_use_id"].is_null() {
                return;
            }
            let e = &value["event"];
            if kind == "stream_event" {
                match e["type"].as_str() {
                    Some("message_start") => live.note(started),
                    Some("content_block_start") if e["content_block"]["type"] == "tool_use" => {
                        live.note(tool)
                    }
                    Some("content_block_delta") if e["delta"]["type"] == "text_delta" => {
                        text(&e["delta"]["text"])
                    }
                    _ => (),
                }
            } else if kind == "result" && super::response::valid_result(&value) {
                full(&value["result"]);
            } else if kind == "assistant" && value["message"]["role"] == "assistant" {
                // Full blocks follow deltas for Claude-family clients. Cursor
                // emits successive assistant messages instead.
                if let Some(blocks) = value["message"]["content"].as_array() {
                    let content: String = blocks
                        .iter()
                        .filter(|b| b["type"] == "text")
                        .filter_map(|b| b["text"].as_str())
                        .collect();
                    if engine == "cursor" {
                        live.delta(&content);
                    } else {
                        live.replace(&content);
                    }
                }
            }
        }
        "gemini" if kind == "message" && value["role"] == "assistant" => text(&value["content"]),
        "pi" if kind == "message_update"
            && value["assistantMessageEvent"]["type"] == "text_delta" =>
        {
            text(&value["assistantMessageEvent"]["delta"])
        }
        "opencode" if kind == "text" => text(&value["part"]["text"]),
        "kimi" if value["role"] == "assistant" => {
            if let Some(blocks) = value["content"].as_array() {
                for part in blocks.iter().filter(|b| b["type"] == "text") {
                    text(&part["text"]);
                }
            } else {
                full(&value["content"]);
            }
        }
        _ => (),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::Board;
    use std::io::Write;

    #[test]
    fn tail_waits_for_complete_records_and_suppresses_private_fields() {
        let board = Board::default();
        let live = board.slot(1);
        live.begin(1);
        let mut f = tempfile::NamedTempFile::new().unwrap();
        let mut tail = Tail::open(f.path(), "claude", &live).unwrap();
        let s=concat!(
            "{\"type\":\"system\",\"cwd\":\"PRIVATE\"}\n",
            "{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"PRIVATE\"}}}\r\n",
            "{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"一二\"}}}\r\n",
            "{\"type\":\"user\",\"content\":\"PRIVATE\"}\n",
            "{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"三\"}}}");
        for b in s.as_bytes().chunks(2) {
            f.write_all(b).unwrap();
            tail.poll(false);
        }
        let data = || serde_json::to_value(board.frames(&[])).unwrap();
        assert_eq!(data()[0]["text"], "一二");
        tail.poll(true);
        assert_eq!(data()[0]["text"], "一二三");
        assert!(!data().to_string().contains("PRIVATE"));
    }
    #[test]
    fn tool_events_and_raw_reasoning_never_reach_the_output() {
        let board = Board::default();
        let live = board.slot(2);
        live.begin(2);
        for (engine, row) in [
            (
                "codex",
                r#"{"type":"item.completed","item":{"type":"reasoning","text":"private"}}"#,
            ),
            (
                "codex",
                r#"{"type":"item.started","item":{"type":"command_execution","args":["private"]}}"#,
            ),
            (
                "antigravity",
                r#"{"event":"step_update","step_update":{"step_type":"thinking","text_delta":"private"}}"#,
            ),
            (
                "gemini",
                r#"{"type":"message","role":"user","content":"private"}"#,
            ),
            (
                "kimi",
                r#"{"role":"assistant","content":[{"type":"think","text":"private"}]}"#,
            ),
            ("dsh", r#"{"type":"reasoning","text":"private"}"#),
            (
                "claude",
                r#"{"type":"result","subtype":"error_during_execution","result":"private"}"#,
            ),
            (
                "workbuddy",
                r#"{"type":"result","stop_reason":"max_tokens","result":"private"}"#,
            ),
            (
                "pi",
                r#"{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"private"}}"#,
            ),
            (
                "opencode",
                r#"{"type":"reasoning","part":{"text":"private"}}"#,
            ),
        ] {
            event(engine, row.as_bytes(), &live);
        }
        assert!(!serde_json::to_string(&board.frames(&[]))
            .unwrap()
            .contains("private"));
    }
}
