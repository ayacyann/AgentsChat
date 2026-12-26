use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

/// Run clients without a shell. Only explicit executable paths and fixed JS entrypoints are accepted.
#[derive(Clone, Debug)]
pub struct Program {
    pub entry: PathBuf,
    pub host: Option<PathBuf>,
}
impl Program {
    pub fn command(&self, dir: &Path) -> Command {
        let mut c = Command::new(self.host.as_ref().unwrap_or(&self.entry));
        if self.host.is_some() {
            c.arg(&self.entry);
        }
        c.current_dir(dir).env_clear();
        for key in [
            "SystemRoot",
            "WINDIR",
            "TEMP",
            "TMP",
            "PATH",
            "ComSpec",
            "PATHEXT",
            "PROCESSOR_ARCHITECTURE",
            "LOCALAPPDATA",
            "APPDATA",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "USERPROFILE",
            "USERDOMAIN",
            "USERNAME",
            "HOME",
            "HOMEDRIVE",
            "HOMEPATH",
            "SystemDrive",
            "LANG",
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "NO_PROXY",
            "SSL_CERT_FILE",
            "NODE_EXTRA_CA_CERTS",
        ] {
            if let Some(v) = std::env::var_os(key) {
                c.env(key, v);
            }
        }
        c.env("NO_COLOR", "1").env("PYTHONUTF8", "1");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        c
    }
}

pub fn isolated(c: &mut Command, root: &Path) -> Result<(), String> {
    for key in [
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME",
        "XDG_DATA_HOME",
        "XDG_STATE_HOME",
    ] {
        c.env(key, root);
    }
    c.env("TEMP", root)
        .env("TMP", root)
        .env_remove("HOMEDRIVE")
        .env_remove("HOMEPATH");
    Ok(())
}

pub fn workspace() -> Result<tempfile::TempDir, String> {
    let tmp = tempfile::Builder::new()
        .prefix("agentschat-")
        .tempdir()
        .map_err(|_| "无法创建临时目录")?;
    fs::create_dir(tmp.path().join("task")).map_err(|_| "无法创建临时工作目录")?;
    Ok(tmp)
}

pub(super) struct Managed {
    pub(super) child: Child,
    #[cfg(all(windows, not(test)))]
    _job: crate::acp_job::ProcessJob,
}
impl Managed {
    pub(super) fn new(cmd: &mut Command) -> Result<Self, String> {
        #[cfg(all(windows, not(test)))]
        {
            use crate::acp_job::*;
            use std::os::windows::io::AsHandle;
            let job = ProcessJob::new().map_err(|_| "无法创建 Agent 进程组")?;
            let mut child = spawn_suspended(cmd).map_err(|_| "无法启动 Agent，请重新检测客户端")?;
            if job
                .assign(child.as_handle())
                .and_then(|_| resume_initial_thread(child.as_handle()))
                .is_err()
            {
                let _ = cleanup_unresumed(&mut child);
                return Err("无法安全接管 Agent 进程".into());
            }
            Ok(Self { child, _job: job })
        }
        #[cfg(any(not(windows), test))]
        {
            Ok(Self {
                child: cmd.spawn().map_err(|_| "无法启动 Agent")?,
            })
        }
    }
}
impl Drop for Managed {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
        // Windows Job closes here and terminates outstanding descendants too.
    }
}

pub struct Output {
    pub success: bool,
    pub out: String,
    pub err: String,
}
pub fn run(
    cmd: &mut Command,
    dir: &Path,
    input: Option<&str>,
    secs: u64,
) -> Result<Output, String> {
    run_cancellable(
        cmd,
        dir,
        input,
        secs,
        &std::sync::atomic::AtomicBool::new(false),
    )
}

pub fn run_cancellable(
    cmd: &mut Command,
    dir: &Path,
    input: Option<&str>,
    secs: u64,
    stop: &std::sync::atomic::AtomicBool,
) -> Result<Output, String> {
    capture(cmd, dir, input, Some(Duration::from_secs(secs)), None, stop)
}

pub fn conversation(
    cmd: &mut Command,
    dir: &Path,
    input: Option<&str>,
    engine: &str,
    live: &crate::live::Live,
    stop: &std::sync::atomic::AtomicBool,
) -> Result<Output, String> {
    capture(cmd, dir, input, None, Some((engine, live)), stop)
}

fn capture(
    cmd: &mut Command,
    dir: &Path,
    input: Option<&str>,
    deadline: Option<Duration>,
    monitor: Option<(&str, &crate::live::Live)>,
    stop: &std::sync::atomic::AtomicBool,
) -> Result<Output, String> {
    if stop.load(std::sync::atomic::Ordering::Acquire) {
        return Err("已取消".into());
    }
    let out = dir.join("stdout.log");
    let err = dir.join("stderr.log");
    cmd.stdout(File::create(&out).map_err(|_| "无法准备客户端输出")?)
        .stderr(File::create(&err).map_err(|_| "无法准备诊断输出")?)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
    let mut process = Managed::new(cmd)?;
    if let Some(text) = input {
        let bytes = text.as_bytes().to_owned();
        if let Some(mut stdin) = process.child.stdin.take() {
            thread::spawn(move || {
                let _ = stdin.write_all(&bytes);
            });
        }
    }
    let mut tail = monitor.and_then(|(engine, live)| {
        live.connected(true);
        live.measure(|m| m.sent = true);
        super::events::Tail::open(&out, engine, live)
    });
    let start = Instant::now();
    let success = loop {
        if stop.load(std::sync::atomic::Ordering::Acquire) {
            if let Some(tail) = &mut tail { tail.poll(true); }
            return Err("已取消".into());
        }
        if [&out, &err]
            .iter()
            .any(|f| fs::metadata(f).is_ok_and(|m| m.len() > 16 * 1024 * 1024))
        {
            return Err("客户端输出过大，已停止本次调用".into());
        }
        let status = process.child.try_wait().map_err(|_| "无法读取进程状态")?;
        if let Some(tail) = &mut tail {
            tail.poll(status.is_some());
        }
        if let Some(status) = status {
            break status.success();
        }
        if let Some((_, live)) = monitor {
            live.probe();
        }
        if let Some(max) = deadline {
            if start.elapsed() > max {
                return Err(format!("本机命令 {} 秒未完成，已停止", max.as_secs()));
            }
        }
        thread::sleep(Duration::from_millis(65))
    };
    drop(process);
    let text = |p: PathBuf| {
        String::from_utf8_lossy(&fs::read(p).unwrap_or_default())
            .trim()
            .trim_start_matches('\u{feff}')
            .to_owned()
    };
    Ok(Output {
        success,
        out: text(out),
        err: text(err),
    })
}

// Codex app-server is JSON-RPC over stdio. Ask only for the account-visible catalog.
// Wait for initialize first, bound waiting and output, then close this short-lived server.
pub fn codex_models(prog: &Program, dir: &Path) -> Result<Vec<Value>, String> {
    let mut cmd = prog.command(dir);
    cmd.args(["app-server", "--listen", "stdio://"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut proc = Managed::new(&mut cmd)?;
    let mut stdin = proc.child.stdin.take().ok_or("缺少输入管道")?;
    let stdout = proc.child.stdout.take().ok_or("缺少输出管道")?;
    let (tx, rx) = mpsc::sync_channel(16);
    thread::spawn(move || {
        use std::io::Read;
        for l in BufReader::new(stdout.take(12 * 1024 * 1024))
            .lines()
            .map_while(Result::ok)
        {
            if let Ok(v) = serde_json::from_str::<Value>(&l) {
                if v["id"].is_number() && tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let mut write = |v: Value| {
        writeln!(stdin, "{v}")
            .and_then(|_| stdin.flush())
            .map_err(|_| "Codex 通信失败")
    };
    write(
        json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"agentschat","title":"AgentsChat","version":env!("CARGO_PKG_VERSION")}}}),
    )?;
    let deadline = Instant::now() + Duration::from_secs(12);
    let read = |id: i64| -> Result<Value, String> {
        loop {
            let v = rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| "Codex 模型目录不可用")?;
            if v["id"] == id {
                if !v["error"].is_null() {
                    return Err("Codex 未提供模型目录".into());
                }
                return Ok(v["result"].clone());
            }
        }
    };
    read(1)?;
    write(json!({"method":"initialized","params":{}}))?;
    let mut items = Vec::new();
    let mut cursor = Value::Null;
    for id in 2..=8 {
        write(
            json!({"id":id,"method":"model/list","params":{"limit":100,"includeHidden":false,"cursor":cursor}}),
        )?;
        let page = read(id)?;
        items.extend(
            page["data"]
                .as_array()
                .ok_or("Codex 目录格式不正确")?
                .iter()
                .filter(|m| m["hidden"] != true)
                .cloned(),
        );
        cursor = page["nextCursor"].clone();
        if !cursor.is_string() {
            break;
        }
    }
    Ok(items)
}
