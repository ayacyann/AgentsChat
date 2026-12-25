//! OpenSSH-backed remote project discovery.
//!
//! Remote projects are intentionally copied to a local workspace before they
//! enter the collaboration runner. The runner's existing path, permission,
//! approval and rollback guards therefore remain the single authority for
//! file access. This module only exposes SSH config discovery, connectivity,
//! read-only browsing and an explicit `scp -r` import.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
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

fn home() -> Res<PathBuf> {
    dirs::home_dir().ok_or_else(|| "无法找到本机用户目录".into())
}

fn config_path() -> Res<PathBuf> {
    Ok(home()?.join(".ssh").join("config"))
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

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn ssh_base(alias: &str) -> Res<Vec<String>> {
    if !valid_alias(alias) {
        return Err("SSH 别名只允许字母、数字、点、下划线和短横线".into());
    }
    Ok(vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=8".into(),
        "-o".into(),
        "ServerAliveInterval=30".into(),
        "-o".into(),
        "ServerAliveCountMax=6".into(),
        alias.into(),
    ])
}

fn run(mut command: Command, timeout: Duration) -> Res<Output> {
    command.stdin(Stdio::null());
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
    let mut command = Command::new("ssh");
    command.args(ssh_base(alias)?).arg("--").arg(remote_command);
    let output = run(command, Duration::from_secs(20))?;
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn python_json(alias: &str, path: &str, script: &str) -> Res<String> {
    let encoded = BASE64.encode(script.as_bytes());
    let command = format!(
        "python3 -c \"import base64;exec(base64.b64decode('{}'))\" -- {}",
        encoded,
        shell_quote(path)
    );
    ssh_output(alias, &command)
}

fn powershell_output(alias: &str, script: &str) -> Res<String> {
    // Windows OpenSSH starts cmd.exe or PowerShell on the remote host. An
    // encoded command avoids a second shell interpreting user-provided paths.
    let encoded = BASE64.encode(
        script
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>(),
    );
    let output = ssh_output(
        alias,
        &format!("powershell -NoProfile -NonInteractive -EncodedCommand {encoded}"),
    )?;
    // Windows OpenSSH can append a PowerShell progress stream as CLIXML even
    // when the command's stdout is plain JSON or text. Keep the command result
    // and discard that transport envelope before parsing it in the caller.
    Ok(clean_powershell_output(&output))
}

fn clean_powershell_output(output: &str) -> String {
    output
        .split_once("#< CLIXML")
        .map(|(body, _)| body)
        .unwrap_or(output)
        .trim_end()
        .to_owned()
}

fn powershell_path(path: &str) -> String {
    format!("'{}'", path.replace('\'', "''"))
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
pub async fn ssh_profiles() -> Res<Vec<SshProfile>> {
    tauri::async_runtime::spawn_blocking(|| {
        let path = config_path()?;
        let text = fs::read_to_string(&path)
            .map_err(|e| format!("无法读取 SSH 配置 {}：{e}", path.display()))?;
        Ok(parse_config(&text))
    })
    .await
    .map_err(|_| String::from("SSH 配置检查失败"))?
}

#[tauri::command]
pub async fn ssh_test(profile: String) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let mut command = Command::new("ssh");
        command.args(ssh_base(&profile)?).arg("--").arg("echo AgentsChat-SSH-ready");
        let output = run(command, Duration::from_secs(15))?;
        let body = String::from_utf8_lossy(&output.stdout).trim().to_owned();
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
if len(data)>1024*1024: raise SystemExit('文件超过 1 MiB，请复制项目后在本地分析')
sys.stdout.buffer.write(data)"#;
        let ps = format!(
            "$p={}; $bytes=[IO.File]::ReadAllBytes($p); if($bytes.Length -gt 1048576){{ throw '文件超过 1 MiB，请复制项目后在本地分析' }}; [Text.Encoding]::UTF8.GetString($bytes)",
            powershell_path(&path)
        );
        python_json(&profile, &path, script)
            .or_else(|_| powershell_output(&profile, &ps))
            .or_else(|_| ssh_output(&profile, &format!("cat -- {}", shell_quote(&path))))
    }).await.map_err(|_| String::from("远端文件读取失败"))?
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
    }
}
