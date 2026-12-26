mod catalog;
mod codex;
mod config;
pub mod discovery;
mod events;
pub mod install;
pub(crate) mod process;
pub mod proxy;
mod relay;
mod response;

use crate::{routes::Route, workbuddy::Message};
use response::needs_login;
use serde_json::{json, Value};
use std::{fs, process::Command};

pub fn custom_engine(name: &str) -> bool {
    matches!(
        name,
        "direct"
            | "codex"
            | "claude"
            | "antigravity"
            | "gemini"
            | "workbuddy"
            | "dsh"
            | "zcode"
            | "qwen"
            | "kimi"
            | "minimax"
            | "grok"
            | "pi"
            | "vibe"
            | "opencode"
            | "copilot"
    )
}
#[tauri::command]
pub async fn available_agents() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut v = json!({});
        for name in discovery::ENGINES {
            v[name] = json!(discovery::resolve(name).is_some());
        }
        v
    })
    .await
    .map_err(|_| "客户端路径检测失败".into())
}
#[tauri::command]
pub async fn inspect_agent(engine: String) -> Result<discovery::Report, String> {
    static CAPACITY: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let slot = CAPACITY.acquire().await.map_err(|_| "检测队列已关闭")?;
    let result = tauri::async_runtime::spawn_blocking(move || discovery::inspect(&engine)).await;
    drop(slot);
    result.map_err(|_| "客户端自检失败")?
}

fn model_arg(cmd: &mut Command, model: &str) {
    if model != "@default" {
        cmd.args(["--model", model]);
    }
}
const TEXT:&str="请按顺序阅读以下文本对话，只回答最后一轮的请求。不得使用工具、访问文件、运行命令、联网或委派。";
const Z_DENY:&str="Read Write Edit MultiEdit NotebookEdit Bash PowerShell Glob Grep WebSearch WebFetch Task Agent ExitPlanMode EnterPlanMode AskUserQuestion Skill TaskStop TodoRead TodoWrite ListSessions ReadSession CreateSession ForkSession SendToSession WaitSessions InterruptSession RenameSession ListModels";

pub fn launch(
    route: Route,
    messages: Vec<Message>,
    secret: String,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    live: crate::live::Live,
) -> Result<String, String> {
    let engine = route.engine.as_str();
    let prog = discovery::resolve(engine).ok_or("未检测到对应客户端，请安装后重新检测。")?;
    let workspace = process::workspace()?;
    let root = workspace.path();
    let task = root.join("task");
    let mut cmd = discovery::command(engine, &prog, &task);
    let prompt = format!("{TEXT}\n{}", json!(messages));
    let guard = if matches!(engine, "grok" | "dsh" | "kimi") && !route.native() {
        Some(relay::Bridge::start(
            &route,
            &prompt,
            &secret,
            live.clone(),
        )?)
    } else {
        None
    };
    let selected = if let Some(bridge) = guard.as_ref() {
        let mut local = route.clone();
        local.base = bridge.base.clone();
        if engine == "dsh" {
            config::dsh_patch(&local, root)?;
        }
        config::prepare(&local, &mut cmd, root, bridge.key())?
    } else {
        config::prepare(&route, &mut cmd, root, &secret)?
    };
    if engine == "codex" {
        if let Some(result) = codex::try_stream(&mut cmd, &route, &task, &prompt, &stop, &live) {
            return result;
        }
        if stop.load(std::sync::atomic::Ordering::Acquire) {
            return Err("已取消".into());
        }
        live.note("当前 Codex 使用命令行消息模式");
        cmd = discovery::command(engine, &prog, &task);
        config::prepare(&route, &mut cmd, root, &secret)?;
    }
    let mut input = Some(prompt.as_str());
    let stream;
    let answer_file = root.join("answer.txt");
    let mut use_file = false;
    // Chat content is passed through stdin wherever the CLI supports it.
    // Prompt-only interfaces accept a single literal argument, never a command string.
    if matches!(engine, "zcode" | "copilot" | "zulu")
        && prompt.encode_utf16().count() + prompt.matches(['"', '\\']).count() > 29000
    {
        return Err("该客户端仅支持较短的命令行输入。请缩短本轮消息或分批提交。".into());
    }
    match engine {
        "codex" | "trae" => {
            if engine == "codex" {
                cmd.args(["-a", "never"]);
            }
            cmd.args([
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--ephemeral",
                "--sandbox",
                "read-only",
                "--color",
                "never",
                "--output-last-message",
            ])
            .arg(&answer_file);
            if engine == "codex" {
                cmd.args([
                    "--no-read-memories",
                    "--no-subagents",
                    "--web-search",
                    "disabled",
                ]);
                if route.native() {
                    cmd.arg("--ignore-user-config");
                }
            }
            model_arg(&mut cmd, &selected);
            cmd.arg("-");
            use_file = true;
        }
        "antigravity" => {
            cmd.args([
                "--no-server",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--disable-slash-commands",
                "--print-timeout",
                "0s",
            ]);
            if route.native() {
                cmd.args(["--settings", config::AGY_PERMISSIONS]);
            }
            model_arg(&mut cmd, &selected);
            stream = json!({"event":"user","message":{"content":prompt}}).to_string() + "\n";
            input = Some(&stream);
        }
        "zcode" => {
            cmd.args([
                "--prompt",
                &prompt,
                "--mode",
                "plan",
                "--disallowed-tools",
                Z_DENY,
                "--output-format",
                "json",
                "--no-color",
            ]);
            input = None;
        }
        "workbuddy" => {
            cmd.args([
                "--print",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--verbose",
                "--tools",
                "",
                "--strict-mcp-config",
                "--no-session-persistence",
                "--permission-mode",
                "dontAsk",
                "--max-turns",
                "1",
            ]);
            model_arg(&mut cmd, &selected);
        }
        "dsh" => {
            if route.native() {
                config::dsh_patch(&route, root)?;
            }
            cmd.args(["headless", "--patch"])
                .arg(root.join("route.json"))
                .args([
                    "--permission-mode",
                    "read-only",
                    "--approval-policy",
                    "never",
                    "--json",
                    "-",
                ]);
        }
        "claude" => {
            if !route.native() {
                cmd.arg("--bare");
            }
            cmd.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
                .args([
                    "-p",
                    "--no-session-persistence",
                    "--tools",
                    "",
                    "--strict-mcp-config",
                    "--output-format",
                    "stream-json",
                    "--include-partial-messages",
                    "--verbose",
                ]);
            model_arg(&mut cmd, &selected);
        }
        "kimi" => {
            cmd.args(["-p", "--stdin", "--output-format", "stream-json"]);
            model_arg(&mut cmd, &selected);
        }
        "minimax" => {
            cmd.args([
                "exec",
                "--input",
                "-",
                "--output-format",
                "stream-json",
                "--max-steps",
                "1",
                "--permission",
                "smart",
                "--no-ptc",
                "--output-last-message",
            ])
            .arg(&answer_file);
            model_arg(&mut cmd, &selected);
            use_file = true;
        }
        "qwen" | "gemini" => {
            if engine == "qwen" {
                cmd.args(["--safe-mode", "--include-partial-messages"]);
                if !route.native() {
                    cmd.args(["--auth-type", "openai", "--openai-base-url", &route.base]);
                }
            } else {
                config::gemini_text_policy(&mut cmd, root)?;
            }
            cmd.args([
                "--approval-mode",
                "plan",
                "--output-format",
                "stream-json",
                "-p",
                TEXT,
            ]);
            model_arg(&mut cmd, &selected);
        }
        "grok" | "vibe" => {
            let file = root.join("input.txt");
            fs::write(&file, &prompt).map_err(|_| "无法创建临时消息")?;
            cmd.arg("--prompt-file").arg(file);
            if engine == "vibe" {
                cmd.args([
                    "--approval-policy",
                    "ask",
                    "--enabled-tools",
                    "none",
                    "--max-turns",
                    "1",
                    "--output",
                    "text",
                ]);
            } else {
                cmd.args([
                    "--permission-mode",
                    "dontAsk",
                    "--disable-web-search",
                    "--disallowed-tools",
                    "run_terminal_command,read_file,search_replace,list_dir,grep,kill_command_or_subagent,todo_write,get_command_or_subagent_output,scheduler_create,scheduler_delete,scheduler_list,monitor,search_tool,use_tool,workflow,enter_plan_mode,exit_plan_mode,ask_user_question,send_feedback,image_gen,image_edit,image_to_video,reference_to_video,write",
                    "--verbatim",
                    "--system-prompt-override",
                    TEXT,
                    "--max-turns","1",
                    "--no-memory",
                    "--no-subagents",
                    "--output-format",
                    "plain",
                ]);
            }
            model_arg(&mut cmd, &selected);
            input = None;
        }
        "opencode" => {
            cmd.env("OPENCODE_DISABLE_AUTOUPDATE", "1").args([
                "run",
                "--pure",
                "--format",
                "json",
                "--title",
                "AgentsChat",
            ]);
            if route.native() {
                cmd.env("OPENCODE_CONFIG_CONTENT", r#"{"permission":{"*":"deny"}}"#);
            }
            model_arg(&mut cmd, &selected);
            cmd.arg(TEXT);
        }
        "pi" => {
            cmd.args([
                "-p",
                "--mode",
                "json",
                "--no-session",
                "--no-tools",
                "--no-extensions",
                "--no-mcp",
                "--no-skills",
                "--no-context-files",
            ]);
            model_arg(&mut cmd, &selected);
        }
        "copilot" => {
            cmd.args([
                "--no-auto-update",
                "--disable-builtin-mcps",
                "--no-custom-instructions",
                "--no-ask-user",
                "--available-tools",
                "--deny-tool=shell",
                "--deny-tool=write",
                "--silent",
                "-p",
                &prompt,
            ]);
            model_arg(&mut cmd, &selected);
            input = None;
        }
        "zulu" => {
            cmd.args([
                "run",
                "--query",
                &prompt,
                "--mode",
                "Ask",
                "--disable-auto-approve",
                "--disable-built-in-skills",
                "--disable-hooks",
                "--display",
                "task",
            ]);
            model_arg(&mut cmd, &selected);
            input = None;
        }
        "kiro" => {
            cmd.args([
                "chat",
                "--no-interactive",
                "--trust-tools=",
                "--workspace-trust=untrusted",
                "--agent-engine",
                "v3",
                "--output-format",
                "text",
                "--wrap",
                "never",
            ]);
            model_arg(&mut cmd, &selected);
        }
        "cursor" => {
            cmd.env("NO_OPEN_BROWSER", "1")
                .env("CURSOR_INVOKED_AS", "cursor-agent")
                .args([
                    "--print",
                    "--mode",
                    "ask",
                    "--output-format",
                    "stream-json",
                    "--stream-partial-output",
                ]);
            model_arg(&mut cmd, &selected);
        }
        "perplexity" => {
            cmd.args([
                "computer",
                "exec",
                "--device",
                "cloud",
                "--incognito",
                "--no-project",
                "--non-interactive",
                "--on-interaction",
                "fail",
                "--no-save-assets",
                "--json",
                "--output-last-message",
            ])
            .arg(&answer_file);
            model_arg(&mut cmd, &selected);
            cmd.arg("-");
            use_file = true;
        }
        "qoder" => {
            cmd.args([
                "--no-session-persistence",
                "--permission-mode",
                "dont_ask",
                "--strict-mcp-config",
                "--tools",
                "",
                "--print",
                "--output-format",
                "json",
            ]);
            model_arg(&mut cmd, &selected);
        }
        _ => return Err("未知客户端".into()),
    }
    let result = process::conversation(&mut cmd, root, input, engine, &live, &stop)?;
    if matches!(engine, "qoder" | "gemini" | "claude" | "qwen" | "cursor" | "workbuddy") {
        live.measure(|m| {
            for value in response::records(&result.out) {
                m.client(engine, &value);
            }
        });
    }
    if let Some(bridge) = guard.as_ref() {
        bridge.finish()?
    }
    if !result.success || (result.out.is_empty() && !use_file) {
        return Err(response::failure(
            &format!("{} {}", result.err, result.out),
            route.native(),
        ));
    }
    let answer = if use_file {
        fs::read_to_string(&answer_file)
            .map_err(|_| response::failure(&result.err, route.native()))?
    } else {
        result.out
    };
    response::parse(engine, &answer, route.native())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn supported_ids() {
        let names = discovery::ENGINES;
        assert_eq!(
            names.iter().collect::<std::collections::HashSet<_>>().len(),
            names.len()
        );
        assert!(discovery::resolve("unknown-program").is_none());
        assert!(!custom_engine("sh"));
        assert!(needs_login(
            "Error: Please sign in to view available models."
        ));
    }
    #[test]
    fn agy_catalog() {
        let names=catalog::parse_agy("Fetching available models...\nAvailable models:\n  Gemini 4 Neon (High)\n  * Gemini 4 Helium (High) (current)\n");
        assert_eq!(names.len(), 2);
        assert_eq!(names[1].id, "Gemini 4 Helium (High)");
    }
}
