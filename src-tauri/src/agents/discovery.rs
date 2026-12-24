use super::process::{self, Program};
use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
};
pub const ENGINES: [&str; 21] = [
    "codex",
    "antigravity",
    "zcode",
    "workbuddy",
    "dsh",
    "claude",
    "kimi",
    "minimax",
    "qwen",
    "gemini",
    "grok",
    "trae",
    "vibe",
    "opencode",
    "pi",
    "copilot",
    "qoder",
    "zulu",
    "cursor",
    "kiro",
    "perplexity",
];

fn executables(engine: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match engine {
        "codex" => (&["codex.exe"], &["@openai/codex/bin/codex.js"]),
        "antigravity" => (&["agy.exe"], &[]),
        "zcode" => (
            &["zcode.exe", "zcode-windows-x64.exe"],
            &["@zcode/cli/dist/zcode.cjs"],
        ),
        "workbuddy" => (
            &["codebuddy.exe", "cbc.exe", "codebuddy-code.exe"],
            &[
                "@tencent-ai/codebuddy-code/dist/codebuddy.mjs",
                "@tencent-ai/codebuddy-code/dist/codebuddy-code.mjs",
                "@tencent-ai/codebuddy-code/bin/codebuddy",
            ],
        ),
        "dsh" => (
            &["dsh.exe"],
            &[
                "@deepseek-ai/dsh/lib/bin.js",
                "@deepseek-ai/dsh/dist/cli.js",
                "@deepseek-ai/dsh/lib/cli.js",
            ],
        ),
        "claude" => (
            &["claude.exe"],
            &[
                "@anthropic-ai/claude-code/bin/claude.exe",
                "@anthropic-ai/claude-code/cli.js",
            ],
        ),
        "kimi" => (&["kimi.exe"], &["@moonshot-ai/kimi-code/dist/main.mjs"]),
        "minimax" => (&["mcode.exe"], &["@minimax-ai/code/cli.js"]),
        "qwen" => (
            &["qwen.exe"],
            &[
                "@qwen-code/qwen-code/cli-entry.js",
                "@qwen-code/qwen-code/cli.js",
            ],
        ),
        "gemini" => (
            &["gemini.exe"],
            &[
                "@google/gemini-cli/bundle/gemini.js",
                "@google/gemini-cli/dist/index.js",
            ],
        ),
        "grok" => (&["grok.exe"], &["@xai-official/grok/bin/grok-native.exe"]),
        "trae" => (&["traecli.exe", "traex.exe"], &[]),
        "vibe" => (&["vibe.exe"], &[]),
        "opencode" => (
            &["opencode.exe"],
            &[
                "opencode-ai/bin/opencode.exe",
                "opencode-windows-x64/bin/opencode.exe",
            ],
        ),
        "pi" => (
            &["pi.exe"],
            &[
                "@earendil-works/pi-coding-agent/dist/bundle/cli.js",
                "@earendil-works/pi-coding-agent/dist/cli.js",
                "@mariozechner/pi-coding-agent/dist/cli.js",
            ],
        ),
        "copilot" => (
            &["copilot.exe"],
            &[
                "@github/copilot-win32-x64/copilot.exe",
                "@github/copilot/npm-loader.js",
            ],
        ),
        "qoder" => (
            &["qodercli.exe", "qoder.exe"],
            &["@qoder-ai/qodercli/bundle/qodercli.js"],
        ),
        "zulu" => (
            &["zulu.exe", "comatecli.exe"],
            &["@comate/zulu/bin/cli.mjs"],
        ),
        "cursor" => (&["cursor-agent.exe"], &[]),
        "kiro" => (&["kiro-cli.exe"], &[]),
        "perplexity" => (&["perplexity.exe"], &[]),
        _ => (&[], &[]),
    }
}

fn bin_dirs() -> Vec<PathBuf> {
    let mut result = Vec::new();
    if let Some(home) = dirs::home_dir() {
        for rel in [
            ".local/bin",
            ".opencode/bin",
            ".kimi/bin",
            ".grok/bin",
            ".trae/bin",
            ".zcode/bin",
            ".cargo/bin",
        ] {
            result.push(home.join(rel));
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        result.push(local.join("agy/bin"));
        result.push(local.join("Kiro-Cli"));
        result.push(local.join("perplexity/cli/current"));
        result.push(local.join("Programs/nodejs"));
        // The Store build of Codex puts its versioned binary here even when Explorer
        // cannot see the npm or chat-specific PATH.
        if let Ok(entries) = fs::read_dir(local.join("OpenAI/Codex/bin")) {
            let mut versions: Vec<_> = entries
                .flatten()
                .filter(|e| e.path().join("codex.exe").is_file())
                .collect();
            versions
                .sort_by_key(|p| std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).ok()));
            result.extend(versions.into_iter().map(|p| p.path()));
        }
    }
    if let Some(app) = dirs::data_dir() {
        result.push(app.join("npm"));
    }
    if let Some(p) = env::var_os("PATH") {
        result.extend(env::split_paths(&p).filter(|p| p.is_absolute()));
    }
    result
}

pub(super) fn private_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|p| p.join("AgentsChat/runtimes"))
}

pub(super) const MANAGED_NODE: &str = "node-24.24.0/node.exe";
pub(super) fn managed_program(engine: &str, folder: &Path, runtime: &Path) -> Option<Program> {
    if !ENGINES.contains(&engine) {
        return None;
    }
    let (exes, modules) = executables(engine);
    let mut candidates: Vec<_> = exes.iter().map(|p| folder.join(p)).collect();
    candidates.extend(modules.iter().map(|p| folder.join("node_modules").join(p)));
    match engine {
        "vibe" => candidates.push(folder.join("Scripts/vibe.exe")),
        "zcode" => candidates.push(folder.join("zcode.cjs")),
        "cursor" => candidates.push(folder.join("dist-package/index.js")),
        _ => (),
    }
    let entry = candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file())?;
    let host = if entry
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        None
    } else if engine == "cursor" {
        Some(entry.with_file_name("node.exe"))
    } else {
        Some(runtime.join(MANAGED_NODE))
    };
    if host.as_ref().is_some_and(|p| !p.is_file()) {
        return None;
    }
    Some(Program { entry, host })
}

pub fn resolve(engine: &str) -> Option<Program> {
    if !ENGINES.contains(&engine) {
        return None;
    }
    let (exes, modules) = executables(engine);
    let dirs = bin_dirs();
    let mut candidates = vec![];
    // This override lives only in the process environment, never in a message, form or webview path.
    if let Some(entry) = env::var_os(format!("AGENTSCHAT_{}_CLI", engine.to_ascii_uppercase())) {
        let p = PathBuf::from(entry);
        if !p.is_absolute()
            || !p.is_file()
            || !matches!(
                p.extension().and_then(|e| e.to_str()),
                Some("exe" | "js" | "cjs" | "mjs")
            )
        {
            return None;
        }
        candidates.push(p);
    }
    for dir in &dirs {
        for name in exes {
            candidates.push(dir.join(name));
        }
    }
    if engine == "cursor" {
        if let Some(local) = dirs::data_local_dir() {
            if let Ok(entries) = fs::read_dir(local.join("cursor-agent/versions")) {
                let mut versions: Vec<_> = entries
                    .flatten()
                    .filter(|e| {
                        e.path().join("node.exe").is_file() && e.path().join("index.js").is_file()
                    })
                    .collect();
                versions.sort_by_key(|p| std::cmp::Reverse(p.file_name()));
                candidates.extend(versions.into_iter().map(|p| p.path().join("index.js")));
            }
        }
    }
    if matches!(engine, "dsh" | "workbuddy" | "zcode") {
        let mut roots = vec![PathBuf::from("D:/"), PathBuf::from("C:/")];
        if let Some(l) = dirs::data_local_dir() {
            roots.push(l.join("Programs"));
            roots.push(l);
        }
        roots.extend(
            ["ProgramFiles", "ProgramFiles(x86)"]
                .iter()
                .filter_map(env::var_os)
                .map(PathBuf::from),
        );
        for p in roots {
            match engine {
                "dsh" => candidates.push(p.join("DeepSeek Harness/DeepSeek Harness.exe")),
                "workbuddy" => candidates.push(
                    p.join("WorkBuddy/resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"),
                ),
                _ => {
                    for rel in [
                        "ZCode/resources/glm/zcode.cjs",
                        "ZCode/resources/zcode-cli/zcode.cjs",
                        "ZCode/resources/agent/zcode.cjs",
                    ] {
                        candidates.push(p.join(rel));
                    }
                }
            }
        }
    }
    for dir in &dirs {
        for path in modules {
            candidates.push(dir.join("node_modules").join(path));
        }
    }
    if let Some(root) = private_dir() {
        for rel in modules {
            candidates.push(root.join("npm/node_modules").join(rel));
        }
        match engine {
            "trae" => candidates.push(root.join("trae/portable/traex.exe")),
            "vibe" => candidates.push(root.join("vibe/Scripts/vibe.exe")),
            "zcode" => candidates.push(root.join("zcode/zcode.cjs")),
            "zulu" => candidates.push(root.join("zulu/node_modules/@comate/zulu/bin/cli.mjs")),
            "cursor" => candidates.push(root.join("cursor/dist-package/index.js")),
            "kiro" => candidates.push(root.join("kiro/kiro-cli.exe")),
            "perplexity" => candidates.push(root.join("perplexity/perplexity.exe")),
            _ => (),
        }
    }
    let Some(entry) = candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file())
    else {
        let runtime = private_dir()?.join("managed");
        return managed_program(engine, &runtime.join(engine), &runtime);
    };
    let host = if entry
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        None
    } else if engine == "cursor" && entry.with_file_name("node.exe").is_file() {
        Some(entry.with_file_name("node.exe"))
    } else {
        let node = private_dir()
            .map(|p| p.join("node-runtime/node_modules/node-win-x64/bin/node.exe"))
            .filter(|p| p.is_file())
            .or_else(|| {
                dirs.iter()
                    .map(|d| d.join("node.exe"))
                    .find(|p| p.is_file())
            })
            .or_else(|| {
                private_dir()
                    .map(|r| r.join("managed").join(MANAGED_NODE))
                    .filter(|p| p.is_file())
            })?;
        Some(node)
    };
    Some(Program { entry, host })
}

pub fn command(engine: &str, prog: &Program, cwd: &Path) -> std::process::Command {
    let mut c = prog.command(cwd);
    if engine == "dsh" && prog.entry.ends_with("DeepSeek Harness.exe") {
        c.env("ELECTRON_RUN_AS_NODE", "1")
            .arg("--expose-internals")
            .arg(prog.entry.parent().unwrap().join(
                "resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js",
            ));
    }
    c
}

#[derive(Serialize, Clone, Debug)]
pub struct Choice {
    pub id: String,
    pub name: String,
}
#[derive(Serialize, Default, Debug)]
pub struct Report {
    pub status: String,
    pub path: String,
    pub host: Option<String>,
    pub version: String,
    pub hint: String,
    pub models: Vec<Choice>,
    /// Presence of local setup is not evidence of a successful sign-in.
    pub setup: Option<bool>,
}
fn local_setup(engine: &str, root: &Path) -> Option<bool> {
    // Only check ordinary file metadata here. Never open a CLI token store.
    let files: &[&str] = match engine {
        "kimi" => &[".kimi-code/config.toml", ".kimi/config.toml"],
        "zcode" => &[".zcode/v2/provider_config.json", ".zcode/cli/config.json"],
        "workbuddy" => &[
            ".codebuddy/models.json",
            ".codebuddy/settings.json",
            ".codebuddy.json",
            ".codebuddy/.credentials.json",
            ".codebuddy/credentials.json",
        ],
        "qwen" => &[
            ".qwen/settings.json",
            ".qwen/oauth_creds.json",
            ".qwen/.env",
        ],
        "pi" => &[".pi/agent/auth.json", ".pi/agent/models.json"],
        "vibe" => &[".vibe/.env", ".vibe/config.toml"],
        "gemini" => &[
            ".gemini/.env",
            ".gemini/oauth_creds.json",
            ".gemini/google_accounts.json",
        ],
        "dsh" => &[".dsh/settings.yaml", ".dsh/.env"],
        "opencode" => &[
            ".config/opencode/opencode.json",
            ".config/opencode/opencode.jsonc",
            ".local/share/opencode/auth.json",
        ],
        _ => return None,
    };
    Some(files.iter().any(|file| {
        root.join(file)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0)
    }))
}
pub fn valid_id(model: &str, display: bool) -> bool {
    !model.is_empty()
        && model.len() <= 180
        && !model.starts_with('-')
        && model == model.trim()
        && model.chars().all(|ch| {
            ch.is_ascii_alphanumeric()
                || "-_./:@".contains(ch)
                || (display && (" +()[],".contains(ch) || ('\u{4e00}'..='\u{9fff}').contains(&ch)))
        })
        && !model.contains("..")
        && !model.starts_with('/')
        && !model.contains("://")
}
pub fn parse_agy(text: &str) -> Vec<Choice> {
    let mut result = vec![];
    for line in text.lines() {
        let id = line
            .trim()
            .trim_start_matches(['*', '-', '•', '✓', '>', ' '])
            .trim_end_matches(" (default)")
            .trim_end_matches(" (current)")
            .trim();
        if !valid_id(id, true)
            || !id.chars().any(|c| c.is_ascii_digit())
            || !id.chars().any(|c| c.is_ascii_alphabetic())
            || id.ends_with(':')
            || id.to_lowercase().contains("available models")
        {
            continue;
        }
        if !result.iter().any(|m: &Choice| m.id == id) {
            result.push(Choice {
                id: id.into(),
                name: id.into(),
            })
        }
    }
    result
}

pub fn inspect(engine: &str) -> Result<Report, String> {
    if !ENGINES.contains(&engine) {
        return Err("不支持此客户端".into());
    }
    let Some(prog) = resolve(engine) else {
        return Ok(Report {
            status: "missing".into(),
            ..Default::default()
        });
    };
    let temp = process::workspace()?;
    let dir = temp.path();
    let task = dir.join("task");
    let mut r = Report {
        status: "detected".into(),
        setup: dirs::home_dir()
            .as_deref()
            .and_then(|d| local_setup(engine, d)),
        path: prog.entry.to_string_lossy().into_owned(),
        host: prog.host.as_ref().map(|p| p.to_string_lossy().into_owned()),
        ..Default::default()
    };
    let probe = |args: &[&str], limit| {
        process::run(command(engine, &prog, &task).args(args), dir, None, limit)
    };
    match probe(&["--version"], if engine == "kiro" { 22 } else { 12 }) {
        Ok(out) if out.success => {
            r.version = format!("{} {}", out.out, out.err)
                .split_whitespace()
                .find(|s| {
                    s.len() < 48
                        && s.matches('.').count() >= 1
                        && s.trim_start_matches('v')
                            .starts_with(|c: char| c.is_ascii_digit())
                        && s.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b".+-".contains(&b))
                })
                .unwrap_or_default()
                .trim_end_matches('.')
                .to_owned();
        }
        _ => {
            r.status = "error".into();
            r.hint = "找到安装路径，未通过版本检查。请检查依赖或重新检测。".into();
            return Ok(r);
        }
    }
    if engine == "codex" {
        if let Ok(out) = probe(&["login", "status"], 7) {
            let check = format!("{} {}", out.out, out.err).to_ascii_lowercase();
            if super::needs_login(&check) {
                r.status = "login".into();
                r.hint = "请先用 codex login 登录，或改用自定义 Responses 服务。".into();
                return Ok(r);
            }
            if out.success && check.contains("logged in") {
                r.status = "authorized".into();
            }
        }
        match process::codex_models(&prog, &task) {
            Ok(models) => {
                for m in models {
                    if let Some(id) = m["model"]
                        .as_str()
                        .or(m["id"].as_str())
                        .filter(|s| valid_id(s, false))
                    {
                        r.models.push(Choice {
                            id: id.into(),
                            name: m["displayName"].as_str().unwrap_or(id).to_owned(),
                        });
                    }
                }
            }
            Err(_) => r.hint = "模型目录暂时不可用，可重新检测或手填 ID。".into(),
        }
    } else if engine == "antigravity" {
        match probe(&["models"], 16) {
            Ok(out) if out.success && !super::needs_login(&format!("{} {}", out.out, out.err)) => {
                r.models = parse_agy(&out.out);
                if !r.models.is_empty() {
                    r.status = "authorized".into()
                } else {
                    r.hint = "未读取到可选模型，请按 agy models 的结果手填。".into()
                }
            }
            Ok(out) if super::needs_login(&format!("{} {}", out.out, out.err)) => {
                r.status = "login".into();
                r.hint = "请运行 agy 登录 Google 账号，再点重新检测。桌面版和 CLI 的登录可能独立。"
                    .into();
            }
            _ => r.hint = "agy models 暂时不可用，请检查网络或登录。".into(),
        }
    } else if engine == "gemini" {
        // This is a CLI catalog, not proof of permission to invoke those models.
        if let Ok(output) = probe(&["models", "--output-format", "json"], 12) {
            if let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(&output.out) {
                for item in items {
                    if let Some(id) = item["modelId"]
                        .as_str()
                        .or_else(|| item["id"].as_str())
                        .filter(|v| valid_id(v, false))
                    {
                        if !r.models.iter().any(|c| c.id == id) {
                            r.models.push(Choice {
                                id: id.to_owned(),
                                name: item["displayName"].as_str().unwrap_or(id).to_owned(),
                            });
                        }
                    }
                }
            }
        }
    } else if matches!(
        engine,
        "trae" | "qoder" | "zulu" | "kiro" | "cursor" | "perplexity" | "grok"
    ) {
        let args: &[&str] = match engine {
            "trae" => &["login", "status"],
            "grok" => &["models"],
            "kiro" => &["whoami"],
            "perplexity" => &["--json", "account", "status"],
            _ => &["status"],
        };
        if let Ok(out) = probe(args, 14) {
            let msg = format!("{} {}", out.err, out.out);
            let signed_in = serde_json::from_str::<serde_json::Value>(&out.out)
                .ok()
                .and_then(|v| v["signed_in"].as_bool());
            if super::needs_login(&msg) || signed_in == Some(false) {
                r.status = "login".into();
                r.hint = "请在终端完成该客户端的登录，然后重新检测。".into()
            } else if out.success
                && (signed_in == Some(true)
                    || msg.to_ascii_lowercase().contains("logged in")
                    || msg.contains("已登录"))
            {
                r.status = "authorized".into()
            }
        }
    } else if engine == "opencode" {
        if let Ok(out) = probe(&["auth", "list"], 10) {
            let text = format!("{} {}", out.out, out.err);
            if out.success && text.contains("0 credentials") && r.setup != Some(true) {
                r.setup = Some(false);
                r.hint = "未发现本机供应商凭据。免费模型和无需密钥的本机模型仍可测试。".into();
            } else if out.success && text.contains("credential") {
                r.setup = Some(true);
            }
        }
    } else if engine == "minimax" {
        if let Ok(out) = probe(&["provider", "list"], 10) {
            if out.success
                && out
                    .out
                    .lines()
                    .any(|l| l.trim_start().starts_with('*') && l.contains("minimax_oauth"))
            {
                r.hint =
                    "本机模式使用 MiniMax 账号。请在终端登录后用「测试」确认，或直接选择代理。"
                        .into();
            } else if out.success && out.out.contains("active") {
                r.setup = Some(true)
            }
        }
    } else if engine == "claude" {
        if let Ok(out) = probe(&["auth", "status", "--json"], 9) {
            if let Ok(state) = serde_json::from_str::<serde_json::Value>(&out.out) {
                if state["loggedIn"] == true
                    && matches!(
                        state["authMethod"].as_str(),
                        Some("api_key" | "auth_token" | "apiKey" | "token" | "oauth_token")
                    )
                {
                    r.setup = Some(true);
                    r.hint = "客户端使用已配置的服务凭据。供应商和账号权限以实际调用为准。".into();
                } else if state["loggedIn"] == true {
                    r.status = "authorized".into()
                } else if state["loggedIn"] == false {
                    r.status = "login".into();
                    r.hint = "请先登录 Claude Code，或使用第三方 Anthropic Messages 服务。".into()
                }
            }
        }
    } else if engine == "workbuddy" {
        r.hint = "本机账号由 CodeBuddy CLI 管理。也可直接选 Magpie 或自定义接口，无需复用桌面凭据。"
            .into()
    } else if engine == "zcode" {
        r.hint = "本机模式由 ZCode 自己选用当前模型。指定模型请用 Magpie 或自定义接口。".into()
    }
    Ok(r)
}
