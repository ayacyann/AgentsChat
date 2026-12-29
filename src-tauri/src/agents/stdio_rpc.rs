//! A short-lived, managed JSON-lines session. Never approve a tool or auth request.
use super::process::Managed;
use crate::live::Live;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError},
    },
    thread,
    time::{Duration, Instant},
};

pub(super) struct Session {
    name: &'static str,
    process: Managed,
    stdin: ChildStdin,
    messages: Receiver<Value>,
}
impl Session {
    pub(super) fn start(cmd: &mut Command, name: &'static str) -> Result<Self, String> {
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut process = Managed::new(cmd)?;
        let stdin = process
            .child
            .stdin
            .take()
            .ok_or(format!("无法连接 {name} 输入"))?;
        let stdout = process
            .child
            .stdout
            .take()
            .ok_or(format!("无法连接 {name} 输出"))?;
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
            name,
            process,
            stdin,
            messages,
        })
    }
    pub(super) fn send(&mut self, v: Value) -> Result<(), String> {
        writeln!(self.stdin, "{}", v)
            .and_then(|_| self.stdin.flush())
            .map_err(|_| format!("无法发送 {} 请求", self.name))
    }
    pub(super) fn next(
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
                return Err(format!("{} 建立隔离会话超时，未发送消息", self.name));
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
                    return Err(format!("{} 会话已断开，未重新发送本次请求", self.name))
                }
                Ok(v) => {
                    if v["method"].is_string() && !v["id"].is_null() {
                        // This channel has no permission to approve tools or credentials.
                        self.send(json!({"id":v["id"],"error":{"code":-32601,"message":"Unavailable in chat session"}}))?;
                        continue;
                    }
                    return Ok(v);
                }
            }
        }
    }
}
