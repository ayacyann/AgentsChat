//! True Codex text deltas via an isolated, ephemeral stdio thread.
//! Compatibility fallback is only possible BEFORE sending turn/start.
use super::{process::Managed, response, TEXT};
use crate::{live::Live, routes::Route};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError},
    },
    thread,
    time::{Duration, Instant},
};

struct Session {
    process: Managed,
    stdin: ChildStdin,
    messages: Receiver<Value>,
}
impl Session {
    fn start(cmd: &mut Command) -> Result<Self, String> {
        cmd.args(["app-server", "--listen", "stdio://"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut process = Managed::new(cmd)?;
        let stdin = process.child.stdin.take().ok_or("无法连接 Codex 输入")?;
        let stdout = process.child.stdout.take().ok_or("无法连接 Codex 输出")?;
        let (tx, messages) = mpsc::sync_channel(32);
        thread::spawn(move || {
            for line in BufReader::new(stdout.take(32 * 1024 * 1024))
                .lines()
                .map_while(Result::ok)
            {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if tx.send(v).is_err() {
                        break;
                    }
                }
            }
        });
        Ok(Self {
            process,
            stdin,
            messages,
        })
    }
    fn send(&mut self, v: Value) -> Result<(), String> {
        writeln!(self.stdin, "{v}")
            .and_then(|_| self.stdin.flush())
            .map_err(|_| "无法发送 Codex 请求".into())
    }
    fn next(
        &mut self,
        stop: &AtomicBool,
        live: &Live,
        handshake: Option<Instant>,
    ) -> Result<Value, String> {
        loop {
            if stop.load(Ordering::Acquire) {
                return Err("已取消".into());
            }
            if handshake.is_some_and(|d| Instant::now() > d) {
                return Err("此 Codex 未提供隔离会话".into());
            }
            if self
                .process
                .child
                .try_wait()
                .map_err(|_| "无法读取进程状态")?
                .is_none()
            {
                live.probe();
            }
            match self.messages.recv_timeout(Duration::from_millis(80)) {
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => {
                    return Err("Codex 会话已断开，未重新发送本次请求".into())
                }
                Ok(v) => {
                    if v["method"].is_string() && !v["id"].is_null() {
                        // This channel has no permission to approve tools or credentials.
                        self.send(json!({"id":v["id"],"error":{"code":-32601,"message":"Unavailable in text-only session"}}))?;
                        continue;
                    }
                    return Ok(v);
                }
            }
        }
    }
    fn ready(
        &mut self,
        route: &Route,
        task: &Path,
        stop: &AtomicBool,
        live: &Live,
    ) -> Result<String, String> {
        let deadline = Instant::now() + Duration::from_secs(12);
        let provider = if route.native() {
            "openai"
        } else {
            "agentschat"
        };
        let mut config = json!({
            "cwd":task,"ephemeral":true,"modelProvider":provider,"allowProviderModelFallback":false,
            "approvalPolicy":"never","sandbox":"read-only","environments":[],
            "isolatedDynamicTools":true,"dynamicTools":[],"baseInstructions":TEXT,
            "developerInstructions":"只提供用户所需的文字或结构化结果。不执行工具，不访问外部环境。",
            "config":{"web_search":"disabled"}
        });
        if route.model != "@default" {
            config["model"] = json!(route.model);
        }
        if let Some(reasoning) = route.reasoning.as_deref() {
            config["config"]["model_reasoning_effort"] = json!(reasoning);
        }
        self.send(json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"agentschat","title":"AgentsChat","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}}))?;
        let mut initialized = false;
        loop {
            let v = self.next(stop, live, Some(deadline))?;
            if !v["error"].is_null() {
                return Err("隔离会话不可用".into());
            }
            match v["id"].as_u64() {
                Some(1) if !initialized => {
                    initialized = true;
                    self.send(json!({"method":"initialized","params":{}}))?;
                    self.send(json!({"id":2,"method":"thread/start","params":config}))?;
                }
                Some(2) if initialized => {
                    let id = verify_thread(&v["result"], provider, &route.model)?;
                    live.measure(|m| m.thread(&id, &v["result"]));
                    return Ok(id);
                }
                _ => (),
            }
        }
    }
    fn turn(
        &mut self,
        id: &str,
        prompt: &str,
        native: bool,
        stop: &AtomicBool,
        live: &Live,
    ) -> Result<String, String> {
        if stop.load(Ordering::Acquire) {
            return Err("已取消".into());
        }
        let mut params =
            json!({"threadId":id,"input":[{"type":"text","text":prompt,"text_elements":[]}]});
        if native {
            params["summary"] = json!("concise");
        }
        self.send(json!({"id":3,"method":"turn/start","params":params}))?;
        live.measure(|m| m.sent = true);
        let mut turn = String::new();
        let mut last = None;
        loop {
            let v = self.next(stop, live, None)?;
            if v["id"] == 3 {
                if !v["error"].is_null() {
                    return Err(response::failure(&v["error"].to_string(), native));
                }
                turn = v["result"]["turn"]["id"]
                    .as_str()
                    .ok_or("Codex 未返回任务编号")?
                    .to_owned();
                live.note("Codex 已开始处理请求");
                continue;
            }
            let p = &v["params"];
            if p["threadId"] != id || turn.is_empty() {
                continue;
            }
            if p["turnId"].is_string() && p["turnId"] != turn {
                continue;
            }
            live.activity();
            let delta = p["delta"].as_str().unwrap_or_default();
            match v["method"].as_str().unwrap_or_default() {
                "thread/tokenUsage/updated" if p["turnId"] == turn => {
                    live.measure(|m| m.turn(id, &p["tokenUsage"]));
                }
                "item/agentMessage/delta" => live.delta(delta),
                "item/reasoning/summaryTextDelta" => live.summary(delta),
                "item/completed"
                    if p["item"]["type"] == "agentMessage"
                        && p["item"]["phase"] != "commentary" =>
                {
                    last = p["item"]["text"].as_str().map(str::to_owned);
                }
                "turn/completed" if p["turn"]["id"] == turn => {
                    if p["turn"]["status"] != "completed" || !p["turn"]["error"].is_null() {
                        return Err(response::failure(&p["turn"]["error"].to_string(), native));
                    }
                    // Only accept a complete assistant item, never a delta buffer.
                    return response::parse("codex", last.as_deref().unwrap_or_default(), native);
                }
                _ => (),
            }
        }
    }
}

fn verify_thread(t: &Value, provider: &str, model: &str) -> Result<String, String> {
    if t["isolatedDynamicTools"] != true
        || t["modelProvider"] != provider
        || (model != "@default" && t["model"] != model)
        || t["approvalPolicy"] != "never"
        || t["sandbox"]["type"] != "readOnly"
        || t["sandbox"]["networkAccess"] != false
        || !t["instructionSources"]
            .as_array()
            .is_some_and(Vec::is_empty)
    {
        return Err("Codex 隔离会话未通过检查".into());
    }
    t["thread"]["id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .map(str::to_string)
        .ok_or("缺少会话编号".into())
}

pub fn try_stream(
    cmd: &mut Command,
    route: &Route,
    task: &Path,
    prompt: &str,
    stop: &AtomicBool,
    live: &Live,
) -> Option<Result<String, String>> {
    let mut session = Session::start(cmd).ok()?;
    live.connected(true);
    let id = session.ready(route, task, stop, live).ok()?;
    Some(session.turn(&id, prompt, route.native(), stop, live))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn never_send_on_unverified_threads() {
        let t = json!({"thread":{"id":"t"},"isolatedDynamicTools":true,"modelProvider":"openai","model":"a","approvalPolicy":"never","sandbox":{"type":"readOnly","networkAccess":false},"instructionSources":[]});
        assert_eq!(verify_thread(&t, "openai", "a").unwrap(), "t");
        assert!(verify_thread(&t, "agentschat", "a").is_err());
        assert!(verify_thread(&t, "openai", "b").is_err());
        for (field, value) in [
            ("isolatedDynamicTools", json!(false)),
            ("approvalPolicy", json!("on-request")),
            ("instructionSources", json!(["unexpected"])),
            ("sandbox", json!({"type":"readOnly","networkAccess":true})),
        ] {
            let mut bad = t.clone();
            bad[field] = value;
            assert!(verify_thread(&bad, "openai", "a").is_err());
        }
    }
}
