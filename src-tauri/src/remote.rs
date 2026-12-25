//! OpenSSH-backed remote project discovery.
//!
//! Remote projects remain on the SSH host unless the user explicitly imports
//! a copy. This module exposes configurable SSH profiles, connectivity,
//! read-only browsing, permission-gated remote commands and an explicit
//! `scp -r` import.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{Mutex, OnceLock},
    time::Duration,
};

pub type Res<T> = Result<T, String>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshProfile {
    pub alias: String,
    pub host_name: String,
    pub user: String,
    pub identity_file: String,
    pub forwards: Vec<String>,
    pub server_alive_interval: Option<u64>,
    pub server_alive_count_max: Option<u64>,
    pub tcp_keep_alive: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub bytes: u64,
    pub modified: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteExecResult {
    pub profile: String,
    pub cwd: String,
    pub command: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub elapsed_ms: u128,
    pub ok: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWriteResult {
    pub profile: String,
    pub path: String,
    pub bytes: usize,
}

fn home() -> Res<PathBuf> {
    dirs::home_dir().ok_or_else(|| "无法找到本机用户目录".into())
}

static ACTIVE_CONFIG: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

fn active_config() -> &'static Mutex<Option<PathBuf>> {
    ACTIVE_CONFIG.get_or_init(|| Mutex::new(None))
}

fn expand_config_path(value: &str) -> Res<PathBuf> {
    let value = value.trim().trim_matches('"');
    if value.is_empty() {
        return Ok(home()?.join(".ssh").join("config"));
    }
    if value == "~" || value.starts_with("~/") || value.starts_with("~\\") {
        return Ok(home()?.join(&value[2..]));
    }
    Ok(PathBuf::from(value))
}

fn config_path() -> Res<PathBuf> {
    let selected = active_config()
        .lock()
        .map_err(|_| "SSH 配置状态不可用")?
        .clone();
    Ok(selected.unwrap_or(home()?.join(".ssh").join("config")))
}

fn set_config_path(value: Option<String>) -> Res<PathBuf> {
    let path = expand_config_path(value.as_deref().unwrap_or(""))?;
    if !path.is_file() {
        return Err(format!("SSH 配置文件不存在：{}", path.display()));
    }
    *active_config().lock().map_err(|_| "SSH 配置状态不可用")? =
        if value.as_deref().unwrap_or("").trim().is_empty() {
            None
        } else {
            Some(path.clone())
        };
    Ok(path)
}

fn display_identity(value: &str) -> String {
    let value = value.trim().trim_matches('"');
    if let Ok(home) = home() {
        if let Ok(relative) = Path::new(value).strip_prefix(&home) {
            return format!(
                "~{}",
                if relative.as_os_str().is_empty() {
                    "".into()
                } else {
                    format!(
                        "{}{}",
                        std::path::MAIN_SEPARATOR,
                        relative.to_string_lossy()
                    )
                }
            );
        }
    }
    value.to_owned()
}

fn value_after(line: &str, key: &str) -> Option<String> {
    let mut parts = line.split_whitespace();
    let first = parts.next()?;
    if !first.eq_ignore_ascii_case(key) {
        return None;
    }
    Some(parts.collect::<Vec<_>>().join(" "))
}

fn parse_config(text: &str) -> Vec<SshProfile> {
    #[derive(Default)]
    struct Draft {
        aliases: Vec<String>,
        host_name: String,
        user: String,
        identity_file: String,
        forwards: Vec<String>,
        interval: Option<u64>,
        count: Option<u64>,
        tcp: Option<String>,
    }
    fn finish(draft: &mut Option<Draft>, out: &mut Vec<SshProfile>) {
        let Some(draft) = draft.take() else { return };
        for alias in draft.aliases {
            if alias.is_empty() || alias.chars().any(|c| matches!(c, '*' | '?' | '!')) {
                continue;
            }
            out.push(SshProfile {
                alias,
                host_name: if draft.host_name.is_empty() {
                    "未指定".into()
                } else {
                    draft.host_name.clone()
                },
                user: if draft.user.is_empty() {
                    "当前用户".into()
                } else {
                    draft.user.clone()
                },
                identity_file: if draft.identity_file.is_empty() {
                    "默认密钥".into()
                } else {
                    display_identity(&draft.identity_file)
                },
                forwards: draft.forwards.clone(),
                server_alive_interval: draft.interval,
                server_alive_count_max: draft.count,
                tcp_keep_alive: draft.tcp.clone(),
            });
        }
    }
    let mut out = Vec::new();
    let mut current: Option<Draft> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(hosts) = value_after(line, "Host") {
            finish(&mut current, &mut out);
            current = Some(Draft {
                aliases: hosts.split_whitespace().map(str::to_owned).collect(),
                ..Default::default()
            });
            continue;
        }
        let Some(draft) = current.as_mut() else {
            continue;
        };
        if let Some(value) = value_after(line, "HostName") {
            draft.host_name = value;
        }
        if let Some(value) = value_after(line, "User") {
            draft.user = value;
        }
        if let Some(value) = value_after(line, "IdentityFile") {
            draft.identity_file = value;
        }
        if let Some(value) = value_after(line, "LocalForward") {
            draft.forwards.push(value);
        }
        if let Some(value) = value_after(line, "ServerAliveInterval") {
            draft.interval = value.parse().ok();
        }
        if let Some(value) = value_after(line, "ServerAliveCountMax") {
            draft.count = value.parse().ok();
        }
        if let Some(value) = value_after(line, "TCPKeepAlive") {
            draft.tcp = Some(value);
        }
    }
    finish(&mut current, &mut out);
    out
}

fn valid_alias(alias: &str) -> bool {
    !alias.trim().is_empty()
        && alias.len() <= 128
        && alias
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn valid_remote_path(path: &str) -> Res<String> {
    let path = path.trim();
    if path.is_empty() || path.len() > 2048 || path.contains('\0') {
        return Err("远端路径无效或过长".into());
    }
    Ok(path.to_owned())
}

fn normalize_remote_path(path: &str) -> Res<String> {
    let path = valid_remote_path(path)?.replace('\\', "/");
    let absolute =
        path.starts_with('/') || path.starts_with('~') || path.chars().nth(1) == Some(':');
    let mut parts = Vec::new();
    for part in path.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if parts.pop().is_none() {
                return Err("远端路径不能越出项目根目录".into());
            }
        } else {
            parts.push(part);
        }
    }
    let mut output = parts.join("/");
    if path.starts_with('/') {
        output.insert(0, '/');
    }
    if path.starts_with('~') && !output.starts_with('~') {
        output.insert(0, '~');
    }
    if output.is_empty() {
        output = if absolute { "/".into() } else { ".".into() };
    }
    Ok(output)
}

fn remote_absolute(path: &str) -> bool {
    path.starts_with('/') || path.starts_with('~') || path.chars().nth(1) == Some(':')
}

fn remote_within(root: &str, candidate: &str) -> bool {
    let root = root.trim_end_matches('/').to_lowercase();
    let candidate = candidate.to_lowercase();
    candidate == root || candidate.starts_with(&(root + "/"))
}

fn project_path(root: &str, requested: &str) -> Res<String> {
    let root = normalize_remote_path(root)?;
    let requested = valid_remote_path(requested)?;
    let combined = if remote_absolute(&requested) {
        requested
    } else {
        format!("{}/{}", root.trim_end_matches('/'), requested)
    };
    let candidate = normalize_remote_path(&combined)?;
    if !remote_within(&root, &candidate) {
        return Err("远端路径必须位于项目根目录内".into());
    }
    Ok(candidate)
}

fn remote_access(value: &str) -> Res<u8> {
    match value.trim().to_lowercase().as_str() {
        "read" => Ok(0),
        "write" => Ok(1),
        "full" => Ok(2),
        _ => Err("远端权限必须是 read、write 或 full".into()),
    }
}

fn command_tokens(input: &str) -> Res<Vec<String>> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    let mut escaped = false;
    for ch in input.trim().chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' && quote != Some('"') {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
            continue;
        }
        match ch {
            '\'' | '"' => quote = Some(ch),
            c if c.is_whitespace() => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            '&' | '|' | ';' | '<' | '>' | '`' | '$' | '(' | ')' | '{' | '}' | '!' => {
                return Err("远端命令不允许 shell 链接、重定向或表达式插值".into())
            }
            c if c.is_control() => return Err("远端命令包含控制字符".into()),
            c => current.push(c),
        }
    }
    if escaped || quote.is_some() {
        return Err("远端命令的引号或转义不完整".into());
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    if tokens.is_empty() || tokens.len() > 64 || tokens.iter().any(|v| v.len() > 2048) {
        return Err("远端命令为空、过长或参数过多".into());
    }
    Ok(tokens)
}

fn command_allowed(tokens: &[String], access: u8) -> Res<()> {
    let program = Path::new(&tokens[0])
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or(&tokens[0])
        .to_lowercase();
    if access >= 2 {
        return Ok(());
    }
    let read_only = [
        "pwd", "ls", "dir", "cat", "type", "head", "tail", "wc", "find", "grep", "rg", "echo",
    ];
    let write_tools = [
        "git", "node", "npm", "python", "python3", "pytest", "cargo", "go", "dotnet", "make",
        "mkdir", "touch", "cp", "mv", "rm", "del", "rmdir",
    ];
    let agent_tools = [
        "codex", "agy", "claude", "gemini", "dsh", "kimi", "qwen", "glm", "minimax",
        "workbuddy", "antigravity", "zcode", "codebuddy", "trae", "mistral", "grok",
    ];
    if read_only.contains(&program.as_str()) {
        return Ok(());
    }
    if program == "git" {
        let subcommand = tokens.get(1).map(|v| v.to_lowercase());
        let allowed = ["status", "diff", "log", "show", "branch"];
        if subcommand.is_some_and(|v| allowed.contains(&v.as_str())) {
            return Ok(());
        }
    }
    if access >= 1 && (write_tools.contains(&program.as_str()) || agent_tools.contains(&program.as_str())) {
        if tokens
            .iter()
            .skip(1)
            .any(|arg| arg.split(['/', '\\']).any(|p| p == ".."))
        {
            return Err("读写权限下命令参数不能越出项目根目录".into());
        }
        return Ok(());
    }
    Err(if access == 0 {
        "只读权限只允许目录查看、文本读取和只读诊断命令".into()
    } else {
        "读写权限只允许项目开发工具和项目根内参数，系统级命令需要完全权限".into()
    })
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn ssh_base(alias: &str) -> Res<Vec<String>> {
    if !valid_alias(alias) {
        return Err("SSH 别名只允许字母、数字、点、下划线和短横线".into());
    }
    let mut args = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=8".into(),
        "-o".into(),
        "ServerAliveInterval=30".into(),
        "-o".into(),
        "ServerAliveCountMax=6".into(),
    ];
    if let Some(path) = active_config()
        .lock()
        .map_err(|_| "SSH 配置状态不可用")?
        .clone()
    {
        args.extend(["-F".into(), path.to_string_lossy().into_owned()]);
    }
    args.push(alias.into());
    Ok(args)
}

fn run(mut command: Command, timeout: Duration) -> Res<Output> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // OpenSSH is a transport for the desktop UI, not an interactive
        // terminal. CREATE_NO_WINDOW prevents cmd.exe/ssh.exe from flashing
        // over the project sheet while a directory is being browsed.
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("无法启动 OpenSSH：{e}"))?;
    let started = std::time::Instant::now();
    loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|e| format!("读取 SSH 状态失败：{e}"))?
        {
            let output = child
                .wait_with_output()
                .map_err(|e| format!("读取 SSH 输出失败：{e}"))?;
            if status.success() {
                return Ok(output);
            }
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(if stderr.is_empty() {
                format!("SSH 命令退出码 {status}")
            } else {
                redact_error(&stderr)
            });
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err("SSH 连接超时，请检查网络、密钥和远端 SSH 服务".into());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

fn redact_error(error: &str) -> String {
    let mut text = error.replace('\r', "");
    let secrets = text
        .split_whitespace()
        .filter(|v| v.contains("token") || v.contains("secret") || v.contains("password"))
        .map(str::to_owned)
        .collect::<Vec<_>>();
    for token in secrets {
        text = text.replace(&token, "[已隐藏]");
    }
    if text.chars().count() > 600 {
        text = text.chars().take(600).collect::<String>() + "…";
    }
    text
}

fn ssh_output(alias: &str, remote_command: &str) -> Res<String> {
    ssh_output_timeout(alias, remote_command, Duration::from_secs(20))
}

fn ssh_output_timeout(alias: &str, remote_command: &str, timeout: Duration) -> Res<String> {
    let mut command = Command::new("ssh");
    command.args(ssh_base(alias)?).arg("--").arg(remote_command);
    let output = run(command, timeout)?;
    // Windows OpenSSH can route a successful PowerShell payload to stderr
    // when the remote subsystem also emits a transport/progress record. Use
    // stdout whenever it contains data, and fall back to stderr only when
    // stdout is empty. Non-zero SSH exits are still rejected by `run`.
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    if stdout.trim().is_empty() && !output.stderr.is_empty() {
        return Ok(String::from_utf8_lossy(&output.stderr).to_string());
    }
    Ok(stdout)
}

fn python_json(alias: &str, path: &str, script: &str) -> Res<String> {
    let encoded = BASE64.encode(script.as_bytes());
    let command = format!(
        "python3 -c \"import sys;sys.stdout.reconfigure(encoding='utf-8',errors='replace');import base64;exec(base64.b64decode('{}'))\" -- {}",
        encoded,
        shell_quote(path)
    );
    ssh_output(alias, &command)
}

fn powershell_output(alias: &str, script: &str) -> Res<String> {
    powershell_output_timeout(alias, script, Duration::from_secs(20))
}

fn powershell_output_timeout(alias: &str, script: &str, timeout: Duration) -> Res<String> {
    // Windows OpenSSH starts cmd.exe or PowerShell on the remote host. An
    // encoded command avoids a second shell interpreting user-provided paths.
    let script = format!(
        "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); [Console]::ErrorEncoding = New-Object System.Text.UTF8Encoding($false);\n{}",
        script
    );
    let encoded = BASE64.encode(
        script
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>(),
    );
    let output = ssh_output_timeout(
        alias,
        &format!("powershell -NoProfile -NonInteractive -EncodedCommand {encoded}"),
        timeout,
    )?;
    // Windows OpenSSH can append a PowerShell progress stream as CLIXML even
    // when the command's stdout is plain JSON or text. Keep the command result
    // and discard that transport envelope before parsing it in the caller.
    Ok(clean_powershell_output(&output))
}

fn clean_powershell_output(output: &str) -> String {
    // Depending on the Windows OpenSSH subsystem, the marker can precede the
    // JSON payload, follow it, or be emitted on a separate stream. Extract a
    // JSON-shaped section first so all three forms are parsed consistently.
    if let Some((before, after)) = output.split_once("#< CLIXML") {
        let before = before.trim_end();
        if before.starts_with('{') || before.starts_with('[') {
            return before.to_owned();
        }
        if let Some(start) = after.find(['{', '[']) {
            let tail = &after[start..];
            let end = tail.find("<Objs").unwrap_or(tail.len());
            let candidate = tail[..end].trim_end();
            if candidate.starts_with('{') || candidate.starts_with('[') {
                return candidate.to_owned();
            }
        }
        return before.to_owned();
    }
    if let Some(start) = output.find(['{', '[']) {
        let tail = &output[start..];
        let end = tail.find("<Objs").unwrap_or(tail.len());
        let candidate = tail[..end].trim_end();
        if candidate.starts_with('{') || candidate.starts_with('[') {
            return candidate.to_owned();
        }
    }
    output.trim_end().to_owned()
}

fn powershell_path(path: &str) -> String {
    format!("'{}'", path.replace('\'', "''"))
}

fn parse_exec_output(
    profile: &str,
    cwd: &str,
    command: &str,
    raw: &str,
    elapsed_ms: u128,
) -> Res<RemoteExecResult> {
    let value: Value =
        serde_json::from_str(raw.trim()).map_err(|e| format!("远端命令返回格式错误：{e}"))?;
    let exit_code = value.get("exitCode").and_then(Value::as_i64).unwrap_or(1) as i32;
    let stdout = value
        .get("stdout")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let stderr = value
        .get("stderr")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    Ok(RemoteExecResult {
        profile: profile.to_owned(),
        cwd: cwd.to_owned(),
        command: command.to_owned(),
        exit_code,
        stdout: redact_error(&stdout),
        stderr: redact_error(&stderr),
        elapsed_ms,
        ok: exit_code == 0,
    })
}

fn python_exec(
    alias: &str,
    cwd: &str,
    tokens: &[String],
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let payload = json!({
        "cwd": cwd,
        "program": tokens[0],
        "args": &tokens[1..],
        "timeout": timeout_seconds,
    });
    let data = BASE64.encode(serde_json::to_vec(&payload).map_err(|e| e.to_string())?);
    let script = r#"import base64,json,subprocess,sys,locale
try:
    sys.stdout.reconfigure(encoding='utf-8',errors='replace')
    sys.stderr.reconfigure(encoding='utf-8',errors='replace')
except Exception:
    pass
p=json.loads(base64.b64decode(sys.argv[1]))
try:
    r=subprocess.run([p['program'],*p['args']],cwd=p['cwd'],capture_output=True,text=True,timeout=p['timeout'])
    print(json.dumps({'exitCode':r.returncode,'stdout':r.stdout[-65536:],'stderr':r.stderr[-65536:]},ensure_ascii=False))
except subprocess.TimeoutExpired as e:
    print(json.dumps({'exitCode':124,'stdout':str(e.stdout or '')[-65536:],'stderr':'远端命令达到时间上限'},ensure_ascii=False))
except Exception as e:
    print(json.dumps({'exitCode':127,'stdout':'','stderr':str(e)[:4096]},ensure_ascii=False))"#;
    let encoded = BASE64.encode(script.as_bytes());
    let remote = format!(
        "python3 -c \"import sys;sys.stdout.reconfigure(encoding='utf-8',errors='replace');import base64;exec(base64.b64decode('{}'))\" -- {}",
        encoded, data
    );
    let started = std::time::Instant::now();
    let raw = ssh_output_timeout(
        alias,
        &remote,
        Duration::from_secs(timeout_seconds.saturating_add(15)),
    )?;
    parse_exec_output(
        alias,
        cwd,
        &tokens.join(" "),
        &raw,
        started.elapsed().as_millis(),
    )
}

fn python_agent_chat(
    alias: &str,
    cwd: &str,
    tokens: &[String],
    prompt: &str,
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let payload = json!({
        "cwd": cwd,
        "program": tokens[0],
        "args": &tokens[1..],
        "prompt": prompt,
        "timeout": timeout_seconds,
    });
    let data = BASE64.encode(serde_json::to_vec(&payload).map_err(|e| e.to_string())?);
    let script = r#"import base64,json,subprocess,sys
try:
    sys.stdout.reconfigure(encoding='utf-8',errors='replace')
    sys.stderr.reconfigure(encoding='utf-8',errors='replace')
except Exception:
    pass
p=json.loads(base64.b64decode(sys.argv[1]))
try:
    r=subprocess.run([p['program'],*p['args']],cwd=p['cwd'],input=p['prompt'],capture_output=True,text=True,timeout=p['timeout'])
    print(json.dumps({'exitCode':r.returncode,'stdout':r.stdout[-65536:],'stderr':r.stderr[-65536:]},ensure_ascii=False))
except subprocess.TimeoutExpired as e:
    print(json.dumps({'exitCode':124,'stdout':str(e.stdout or '')[-65536:],'stderr':'远端 Agent 达到时间上限'},ensure_ascii=False))
except Exception as e:
    print(json.dumps({'exitCode':127,'stdout':'','stderr':str(e)[:4096]},ensure_ascii=False))"#;
    let encoded = BASE64.encode(script.as_bytes());
    let remote = format!(
        "python3 -c \"import sys;sys.stdout.reconfigure(encoding='utf-8',errors='replace');import base64;exec(base64.b64decode('{}'))\" -- {}",
        encoded, data
    );
    let started = std::time::Instant::now();
    let raw = ssh_output_timeout(
        alias,
        &remote,
        Duration::from_secs(timeout_seconds.saturating_add(15)),
    )?;
    parse_exec_output(
        alias,
        cwd,
        &tokens.join(" "),
        &raw,
        started.elapsed().as_millis(),
    )
}

fn powershell_exec(
    alias: &str,
    cwd: &str,
    tokens: &[String],
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let args = tokens
        .iter()
        .skip(1)
        .map(|v| powershell_path(v))
        .collect::<Vec<_>>()
        .join(",");
    let script = format!(
        "$ErrorActionPreference='Stop'; $cwd={}; $program={}; $args=@({}); try {{ Set-Location -LiteralPath $cwd; $out=& $program @args 2>&1 | Out-String; $code=if($LASTEXITCODE -is [int]){{$LASTEXITCODE}}else{{0}}; [pscustomobject]@{{exitCode=$code;stdout=$out;stderr=''}} | ConvertTo-Json -Compress }} catch {{ [pscustomobject]@{{exitCode=1;stdout='';stderr=$_.Exception.Message}} | ConvertTo-Json -Compress }}",
        powershell_path(cwd),
        powershell_path(&tokens[0]),
        args,
    );
    let started = std::time::Instant::now();
    let raw = powershell_output_timeout(
        alias,
        &script,
        Duration::from_secs(timeout_seconds.saturating_add(15)),
    )?;
    parse_exec_output(
        alias,
        cwd,
        &tokens.join(" "),
        &raw,
        started.elapsed().as_millis(),
    )
}

fn powershell_agent_chat(
    alias: &str,
    cwd: &str,
    tokens: &[String],
    prompt: &str,
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let payload = json!({
        "cwd": cwd,
        "program": tokens[0],
        "args": &tokens[1..],
        "prompt": prompt,
        "timeout": timeout_seconds,
    });
    let data = BASE64.encode(serde_json::to_vec(&payload).map_err(|e| e.to_string())?);
    let script = format!(
        "function tailText([string]$value){{ if($null -eq $value){{ return '' }}; if($value.Length -gt 65536){{ return $value.Substring($value.Length-65536) }}; return $value }}; $p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{}')) | ConvertFrom-Json; $psi=New-Object Diagnostics.ProcessStartInfo; $psi.FileName=$p.program; $psi.WorkingDirectory=$p.cwd; $psi.Arguments=(@($p.args) | ForEach-Object {{ \"'\" + $_.Replace(\"'\",\"''\") + \"'\" }} ) -join ' '; $psi.UseShellExecute=$false; $psi.CreateNoWindow=$true; $psi.RedirectStandardInput=$true; $psi.RedirectStandardOutput=$true; $psi.RedirectStandardError=$true; $proc=New-Object Diagnostics.Process; $proc.StartInfo=$psi; try {{ [void]$proc.Start(); $proc.StandardInput.Write($p.prompt); $proc.StandardInput.Close(); $outTask=$proc.StandardOutput.ReadToEndAsync(); $errTask=$proc.StandardError.ReadToEndAsync(); if(-not $proc.WaitForExit([int]$p.timeout*1000)){{ $proc.Kill(); [pscustomobject]@{{exitCode=124;stdout='';stderr='远端 Agent 达到时间上限'}} | ConvertTo-Json -Compress; exit }}; [pscustomobject]@{{exitCode=$proc.ExitCode;stdout=(tailText $outTask.Result);stderr=(tailText $errTask.Result)}} | ConvertTo-Json -Compress }} catch {{ [pscustomobject]@{{exitCode=127;stdout='';stderr=$_.Exception.Message}} | ConvertTo-Json -Compress }}",
        data
    );
    let started = std::time::Instant::now();
    let raw = powershell_output_timeout(
        alias,
        &script,
        Duration::from_secs(timeout_seconds.saturating_add(15)),
    )?;
    parse_exec_output(
        alias,
        cwd,
        &tokens.join(" "),
        &raw,
        started.elapsed().as_millis(),
    )
}

fn execute_remote(
    profile: &str,
    root: &str,
    cwd: &str,
    command: &str,
    access: &str,
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let level = remote_access(access)?;
    let root = normalize_remote_path(root)?;
    let cwd = project_path(&root, cwd)?;
    let tokens = command_tokens(command)?;
    command_allowed(&tokens, level)?;
    python_exec(profile, &cwd, &tokens, timeout_seconds)
        .or_else(|_| powershell_exec(profile, &cwd, &tokens, timeout_seconds))
}

fn execute_agent_chat(
    profile: &str,
    root: &str,
    cwd: &str,
    command: &str,
    prompt: &str,
    access: &str,
    timeout_seconds: u64,
) -> Res<RemoteExecResult> {
    let level = remote_access(access)?;
    if level < 1 {
        return Err("远端 Agent 需要读写或完全权限，避免只读项目被模型修改".into());
    }
    if prompt.len() > 512 * 1024 {
        return Err("远端 Agent 提示不能超过 512 KiB".into());
    }
    let root = normalize_remote_path(root)?;
    let cwd = project_path(&root, cwd)?;
    let tokens = command_tokens(command)?;
    command_allowed(&tokens, level)?;
    python_agent_chat(profile, &cwd, &tokens, prompt, timeout_seconds).or_else(|python_error| {
        powershell_agent_chat(profile, &cwd, &tokens, prompt, timeout_seconds)
            .map_err(|powershell_error| format!("远端 Agent 启动失败：{python_error}；{powershell_error}"))
    })
}

fn python_write(alias: &str, path: &str, content: &str) -> Res<()> {
    let payload = json!({"path": path, "content": content});
    let data = BASE64.encode(serde_json::to_vec(&payload).map_err(|e| e.to_string())?);
    let script = r#"import base64,json,os,sys
try: sys.stdout.reconfigure(encoding='utf-8',errors='replace')
except Exception: pass
p=json.loads(base64.b64decode(sys.argv[1]))
os.makedirs(os.path.dirname(p['path']) or '.',exist_ok=True)
with open(p['path'],'w',encoding='utf-8',newline='') as f:f.write(p['content'])"#;
    let encoded = BASE64.encode(script.as_bytes());
    let remote = format!(
        "python3 -c \"import sys;sys.stdout.reconfigure(encoding='utf-8',errors='replace');import base64;exec(base64.b64decode('{}'))\" -- {}",
        encoded, data
    );
    ssh_output(alias, &remote).map(|_| ())
}

fn powershell_write(alias: &str, path: &str, content: &str) -> Res<()> {
    let content = BASE64.encode(content.as_bytes());
    let script = format!(
        "$p={}; $b=[Convert]::FromBase64String('{}'); $parent=[IO.Path]::GetDirectoryName($p); if($parent){{[IO.Directory]::CreateDirectory($parent) | Out-Null}}; [IO.File]::WriteAllBytes($p,$b)",
        powershell_path(path), content
    );
    powershell_output(alias, &script).map(|_| ())
}

fn fallback_entries(alias: &str, path: &str) -> Res<Vec<RemoteEntry>> {
    let raw = ssh_output(alias, &format!("ls -la -- {}", shell_quote(path)))?;
    Ok(raw
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() || line.starts_with("total ") {
                return None;
            }
            let name = line
                .split_whitespace()
                .skip(8)
                .collect::<Vec<_>>()
                .join(" ");
            if name.is_empty() || name == "." || name == ".." {
                return None;
            }
            Some(RemoteEntry {
                name: name.clone(),
                path: format!("{}/{}", path.trim_end_matches('/'), name),
                kind: "unknown".into(),
                bytes: 0,
                modified: None,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn ssh_profiles(config_file: Option<String>) -> Res<Vec<SshProfile>> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = config_file {
            set_config_path(Some(path))?;
        } else {
            *active_config().lock().map_err(|_| "SSH 配置状态不可用")? = None;
        }
        let path = config_path()?;
        let text = fs::read_to_string(&path)
            .map_err(|e| format!("无法读取 SSH 配置 {}：{e}", path.display()))?;
        Ok(parse_config(&text))
    })
    .await
    .map_err(|_| String::from("SSH 配置检查失败"))?
}

#[tauri::command]
pub async fn ssh_set_config(config_file: Option<String>) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        if config_file.as_deref().unwrap_or("").trim().is_empty() {
            *active_config().lock().map_err(|_| "SSH 配置状态不可用")? = None;
            return Ok(json!({"path": config_path()?.to_string_lossy(), "custom": false}));
        }
        let path = set_config_path(config_file)?;
        Ok(json!({"path": path.to_string_lossy(), "custom": true}))
    })
    .await
    .map_err(|_| String::from("SSH 配置切换失败"))?
}

#[tauri::command]
pub async fn ssh_config_read(config_file: Option<String>) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = expand_config_path(config_file.as_deref().unwrap_or(""))?;
        let content = fs::read_to_string(&path).unwrap_or_default();
        Ok(json!({"path": path.to_string_lossy(), "content": content}))
    })
    .await
    .map_err(|_| String::from("SSH 配置读取失败"))?
}

#[tauri::command]
pub async fn ssh_config_write(config_file: String, content: String) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = expand_config_path(&config_file)?;
        if content.len() > 256 * 1024 {
            return Err("SSH 配置文件不能超过 256 KiB".into());
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建 SSH 配置目录：{e}"))?;
        }
        fs::write(&path, content)
            .map_err(|e| format!("无法写入 SSH 配置 {}：{e}", path.display()))?;
        *active_config().lock().map_err(|_| "SSH 配置状态不可用")? = Some(path.clone());
        Ok(json!({"path": path.to_string_lossy()}))
    })
    .await
    .map_err(|_| String::from("SSH 配置写入失败"))?
}

#[tauri::command]
pub async fn open_local_project_directory(path: String) -> Res<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(path.trim().trim_matches('"'));
        if !path.is_dir() {
            return Err("本地项目目录不存在或不是文件夹".into());
        }
        tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| String::from("打开本地项目目录失败"))?
}

#[tauri::command]
pub async fn ssh_test(profile: String) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let mut command = Command::new("ssh");
        command.args(ssh_base(&profile)?).arg("--").arg("echo AgentsChat-SSH-ready");
        let output = run(command, Duration::from_secs(15))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let body = if stdout.trim().is_empty() {
            String::from_utf8_lossy(&output.stderr).trim().to_owned()
        } else {
            stdout.trim().to_owned()
        };
        Ok(json!({"profile": profile, "ready": body == "AgentsChat-SSH-ready", "elapsedMs": started.elapsed().as_millis()}))
    }).await.map_err(|_| String::from("SSH 测试失败"))?
}

#[tauri::command]
pub async fn ssh_list_directory(profile: String, path: String) -> Res<Vec<RemoteEntry>> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = valid_remote_path(&path)?;
        let script = r#"import json,os,sys
p=os.path.expanduser(sys.argv[1])
out=[]
for name in sorted(os.listdir(p), key=lambda s:s.lower()):
    full=os.path.join(p,name)
    try:
        st=os.stat(full)
        kind='directory' if os.path.isdir(full) else ('file' if os.path.isfile(full) else 'other')
        out.append({'name':name,'path':full,'kind':kind,'bytes':st.st_size,'modified':int(st.st_mtime*1000)})
    except OSError:
        out.append({'name':name,'path':full,'kind':'unknown','bytes':0,'modified':None})
print(json.dumps(out, ensure_ascii=False))"#;
        let ps = format!(
            "$p={}; $items=@(Get-ChildItem -LiteralPath $p -Force | ForEach-Object {{ [pscustomobject]@{{ name=$_.Name; path=$_.FullName; kind=$(if($_.PSIsContainer){{'directory'}}else{{'file'}}); bytes=$(if($_.PSIsContainer){{0}}else{{[int64]$_.Length}}); modified=$(if($_.LastWriteTime){{([DateTimeOffset]$_.LastWriteTime).ToUnixTimeMilliseconds()}}else{{ $null }}) }} }}); $items | ConvertTo-Json -Compress",
            powershell_path(&path)
        );
        match python_json(&profile, &path, script)
            .or_else(|_| powershell_output(&profile, &ps))
            .and_then(|raw| serde_json::from_str::<Vec<RemoteEntry>>(raw.trim()).map_err(|e| format!("远端目录返回格式错误：{e}"))) {
            Ok(entries) => Ok(entries.into_iter().take(500).collect()),
            Err(_) => fallback_entries(&profile, &path),
        }
    }).await.map_err(|_| String::from("远端目录读取失败"))?
}

#[tauri::command]
pub async fn ssh_read_text(profile: String, path: String) -> Res<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = valid_remote_path(&path)?;
        let script = r#"import os,sys
p=os.path.expanduser(sys.argv[1])
with open(p,'rb') as f:
    data=f.read(1024*1024+1)
if len(data)>1024*1024: raise SystemExit('文件超过 1 MiB，请在远端任务控制台使用 head 或 tail 分段读取，或按需下载')
sys.stdout.buffer.write(data)"#;
        let ps = format!(
            "$p={}; $bytes=[IO.File]::ReadAllBytes($p); if($bytes.Length -gt 1048576){{ throw '文件超过 1 MiB，请在远端任务控制台使用 head 或 tail 分段读取，或按需下载' }}; [Text.Encoding]::UTF8.GetString($bytes)",
            powershell_path(&path)
        );
        python_json(&profile, &path, script)
            .or_else(|_| powershell_output(&profile, &ps))
            .or_else(|_| ssh_output(&profile, &format!("cat -- {}", shell_quote(&path))))
    }).await.map_err(|_| String::from("远端文件读取失败"))?
}

#[tauri::command]
pub async fn ssh_exec(
    profile: String,
    root: String,
    cwd: String,
    command: String,
    access: String,
    timeout_seconds: Option<u64>,
) -> Res<RemoteExecResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let timeout = timeout_seconds.unwrap_or(300).clamp(1, 1800);
        execute_remote(&profile, &root, &cwd, &command, &access, timeout)
    })
    .await
    .map_err(|_| String::from("远端命令执行失败"))?
}

#[tauri::command]
pub async fn ssh_agent_chat(
    profile: String,
    root: String,
    cwd: String,
    command: String,
    prompt: String,
    access: String,
    timeout_seconds: Option<u64>,
) -> Res<RemoteExecResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let timeout = timeout_seconds.unwrap_or(300).clamp(1, 1800);
        execute_agent_chat(&profile, &root, &cwd, &command, &prompt, &access, timeout)
    })
    .await
    .map_err(|_| String::from("远端 Agent 执行失败"))?
}

#[tauri::command]
pub async fn ssh_write_text(
    profile: String,
    root: String,
    path: String,
    content: String,
    access: String,
) -> Res<RemoteWriteResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let level = remote_access(&access)?;
        if level < 1 {
            return Err("只读权限不能写入远端文件".into());
        }
        if content.len() > 512 * 1024 {
            return Err("远端写入文件不能超过 512 KiB".into());
        }
        let path = project_path(&root, &path)?;
        python_write(&profile, &path, &content)
            .or_else(|_| powershell_write(&profile, &path, &content))?;
        Ok(RemoteWriteResult {
            profile,
            path,
            bytes: content.len(),
        })
    })
    .await
    .map_err(|_| String::from("远端文件写入失败"))?
}

#[tauri::command]
pub async fn ssh_download_project(
    profile: String,
    remote_path: String,
    local_path: String,
) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let remote_path = valid_remote_path(&remote_path)?;
        let local_root = PathBuf::from(local_path.trim());
        if !local_root.is_dir() {
            return Err("本地目标必须是已存在的目录".into());
        }
        let name = Path::new(remote_path.trim_end_matches(['/', '\\']))
            .file_name()
            .and_then(|v| v.to_str())
            .filter(|v| !v.is_empty())
            .unwrap_or("remote-project");
        let destination = local_root.join(name);
        if destination.exists() {
            return Err(format!("本地目标已存在：{}", destination.display()));
        }
        let mut command = Command::new("scp");
        command
            .args([
                "-r",
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=8",
                "-o",
                "ServerAliveInterval=30",
                "-o",
                "ServerAliveCountMax=6",
            ])
            .arg(format!("{}:{}", profile, remote_path))
            .arg(&local_root);
        run(command, Duration::from_secs(300))?;
        Ok(json!({"name": name, "path": destination.to_string_lossy(), "profile": profile}))
    })
    .await
    .map_err(|_| String::from("远端项目复制失败"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_named_hosts_without_wildcard_stanzas() {
        let profiles = parse_config(
            r#"
Host *
  ServerAliveInterval 30
Host AYA 405
  HostName 100.108.182.46
  User AYA
  IdentityFile ~/.ssh/id_ed25519
  LocalForward 38425 127.0.0.1:38425
  ServerAliveCountMax 6
Host 405
  HostName 100.97.2.14
  User 405
"#,
        );
        assert_eq!(profiles.len(), 3);
        assert_eq!(profiles[0].alias, "AYA");
        assert_eq!(profiles[0].forwards[0], "38425 127.0.0.1:38425");
        assert_eq!(profiles[2].alias, "405");
    }

    #[test]
    fn rejects_shell_metacharacters_in_alias() {
        assert!(ssh_base("AYA; whoami").is_err());
        assert_eq!(shell_quote("a'b"), "'a'\"'\"'b'");
    }

    #[test]
    fn removes_windows_openssh_powershell_transport_envelope() {
        assert_eq!(
            clean_powershell_output("[{\"name\":\"src\"}]#< CLIXML\r\n..."),
            "[{\"name\":\"src\"}]"
        );
        assert_eq!(clean_powershell_output("plain text\r\n"), "plain text");
        assert!(clean_powershell_output(
            "python error\r\n#< CLIXML\r\n{\"exitCode\":0,\"stdout\":\"ok\"}\r\n<Objs Version=\"1\">"
        )
        .starts_with('{'));
        assert_eq!(
            clean_powershell_output(
                "#< CLIXML\r\n{\"exitCode\":0,\"stdout\":\"probe\",\"stderr\":\"\"}\r\n<Objs Version=\"1\">"
            ),
            "{\"exitCode\":0,\"stdout\":\"probe\",\"stderr\":\"\"}"
        );
    }

    #[test]
    fn remote_permissions_gate_commands_and_root_paths() {
        assert!(command_allowed(&command_tokens("git status").unwrap(), 0).is_ok());
        assert!(command_allowed(&command_tokens("npm test").unwrap(), 0).is_err());
        assert!(command_allowed(&command_tokens("npm test").unwrap(), 1).is_ok());
        assert!(command_tokens("git status && whoami").is_err());
        assert!(project_path("~/workspace", "src/app.js").is_ok());
        assert!(project_path("~/workspace", "../secrets.txt").is_err());
        assert!(project_path("C:/workspace", "C:/workspace/src/app.js").is_ok());
        assert!(project_path("C:/workspace", "C:/other/app.js").is_err());
    }

    #[test]
    #[ignore = "requires the user's configured AYA and 405 SSH hosts"]
    fn live_aya_and_405_can_run_read_only_commands() {
        if std::env::var("AGENTSCHAT_SSH_LIVE").as_deref() != Ok("1") {
            return;
        }
        let marker = format!(".agentschat-ssh-test-{}.txt", std::process::id());
        for alias in ["AYA", "405"] {
            let probe = powershell_output_timeout(
                alias,
                "[pscustomobject]@{exitCode=0;stdout='probe';stderr=''} | ConvertTo-Json -Compress",
                Duration::from_secs(30),
            )
            .expect("PowerShell probe should run");
            println!("{alias} cleaned PowerShell probe: {probe:?}");
            let result = execute_remote(alias, "~", "~", "pwd", "read", 30)
                .expect("configured SSH host should run pwd");
            assert!(result.ok, "{alias} returned {}", result.exit_code);
            assert!(!result.stdout.trim().is_empty(), "{alias} returned no cwd");

            let echo = execute_remote(
                alias,
                "~",
                "~",
                "echo AgentsChat-remote-exec-ok",
                "read",
                30,
            )
            .expect("configured SSH host should execute a read-only command");
            assert!(echo.ok && echo.stdout.contains("AgentsChat-remote-exec-ok"));
            assert!(execute_remote(alias, "~", "~", "npm test", "read", 30).is_err());

            let path = format!("~/{marker}");
            let content = format!("AgentsChat remote write test for {alias}");
            python_write(alias, &path, &content)
                .or_else(|_| powershell_write(alias, &path, &content))
                .expect("configured SSH host should accept an explicit remote write");
            let read_script = format!(
                "$p={}; [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($p))",
                powershell_path(&path)
            );
            let read_back =
                powershell_output(alias, &read_script).expect("remote write should be readable");
            assert_eq!(read_back.trim(), content);
            let cleanup = format!(
                "$p={}; if(Test-Path -LiteralPath $p){{Remove-Item -LiteralPath $p -Force}}",
                powershell_path(&path)
            );
            powershell_output(alias, &cleanup).expect("remote test file should be cleaned up");
        }
    }
}
