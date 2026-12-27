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
use std::{fs, path::Path, process::{Command, Stdio}};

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

fn effort_suffix(id: &str) -> Option<(&str, &str)> {
    for (suffix, value) in [
        ("-xhigh", "xhigh"),
        ("-medium", "medium"),
        ("-minimal", "minimal"),
        ("-none", "none"),
        ("-high", "high"),
        ("-low", "low"),
        ("-max", "max"),
        ("-ultra", "ultra"),
    ] {
        if id.to_ascii_lowercase().ends_with(suffix) && id.len() > suffix.len() {
            return Some((&id[..id.len() - suffix.len()], value));
        }
    }
    None
}

fn antigravity_reasoning_choices(model: Option<&str>, rows: &[discovery::Choice]) -> Vec<Value> {
    let selected = model.and_then(|value| effort_suffix(value).map(|(base, _)| base).or(Some(value)));
    let mut choices = Vec::new();
    for row in rows {
        let Some((base, effort)) = effort_suffix(&row.id) else { continue; };
        if selected.is_some_and(|value| !value.eq_ignore_ascii_case(base)) { continue; }
        if !choices.iter().any(|item: &Value| item["value"] == effort) {
            choices.push(json!({
                "value": effort,
                "label": if effort == "xhigh" { "XHigh".to_owned() } else { effort[..1].to_uppercase() + &effort[1..] },
            }));
        }
    }
    let order = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
    choices.sort_by_key(|item| order.iter().position(|value| Some(*value) == item["value"].as_str()).unwrap_or(order.len()));
    choices
}

fn manual_codex_reasoning_choices() -> Vec<Value> {
    ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]
        .into_iter()
        .map(|value| json!({
            "value": value,
            "label": if value == "xhigh" { "XHigh".to_owned() } else { value[..1].to_uppercase() + &value[1..] },
        }))
        .collect()
}

fn antigravity_model_catalog() -> Result<Vec<discovery::Choice>, String> {
    let program = discovery::resolve("antigravity")
        .ok_or("未检测到 Antigravity CLI，无法读取思考等级目录")?;
    let mut command = discovery::command("antigravity", &program, Path::new("."));
    let output = command
        .arg("models")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|_| "无法读取 Antigravity 模型目录")?;
    if !output.status.success() {
        return Err("Antigravity 模型目录读取失败，未返回思考等级元数据".into());
    }
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok(catalog::parse_agy(&text))
}

/// The milestone binary does not include the legacy ACP adapter. Keep this
/// command backed by the real local catalogs instead of returning invented
/// levels. Antigravity levels come only from agy's actual model variants.
#[tauri::command]
pub async fn cli_session_model_options(runtime_kind: String, model: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if runtime_kind == "codex" {
            return Ok(json!({
                "supported": true,
                "observed": false,
                "selection": { "model": model, "reasoning": Value::Null },
                "model": [],
                "reasoning": manual_codex_reasoning_choices(),
                "reasoningEditable": true,
                "reasoningLocked": false,
            }));
        }
        if runtime_kind != "antigravity" {
            return Ok(json!({
                "supported": false,
                "observed": false,
                "selection": { "model": model, "reasoning": Value::Null },
                "model": [],
                "reasoning": [],
                "reasoningEditable": false,
                "reasoningLocked": false,
            }));
        }
        let rows = antigravity_model_catalog()?;
        let reasoning = antigravity_reasoning_choices(model.as_deref(), &rows);
        let reasoning_editable = !reasoning.is_empty();
        let models = rows
            .iter()
            .map(|row| {
                let (id, _) = effort_suffix(&row.id).unwrap_or((&row.id, ""));
                json!({ "value": id, "label": row.name })
            })
            .fold(Vec::<Value>::new(), |mut result, item| {
                if !result.iter().any(|existing| existing["value"] == item["value"]) { result.push(item); }
                result
            });
        Ok(json!({
            "supported": true,
            "observed": true,
            "selection": { "model": model, "reasoning": Value::Null },
            "model": models,
            "reasoning": reasoning,
            "reasoningEditable": reasoning_editable,
            "reasoningLocked": false,
        }))
    })
    .await
    .map_err(|_| String::from("读取模型目录任务失败"))?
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

fn model_for_project_request(route: &Route, selected: &str) -> String {
    if route.engine == "antigravity" && route.native() && route.reasoning.is_some() {
        effort_suffix(selected)
            .map(|(base, _)| base.to_owned())
            .unwrap_or_else(|| selected.to_owned())
    } else {
        selected.to_owned()
    }
}

fn configure_project_reasoning(cmd: &mut Command, route: &Route) -> Result<(), String> {
    let Some(reasoning) = route.reasoning.as_deref() else { return Ok(()); };
    match route.engine.as_str() {
        "claude" => {
            if !matches!(reasoning, "low" | "medium" | "high" | "xhigh" | "max" | "ultracode") {
                return Err("Claude 不接受所选思考等级，未发送请求".into());
            }
            cmd.args(["--effort", reasoning]);
        },
        "antigravity" => {
            if !matches!(reasoning, "low" | "medium" | "high" | "xhigh" | "max") {
                return Err("Antigravity 不接受所选思考等级，未发送请求".into());
            }
            if route.native() && route.model != "@default" {
                let rows = antigravity_model_catalog()?;
                let choices = antigravity_reasoning_choices(Some(&route.model), &rows);
                if choices.is_empty() {
                    return Err("Antigravity 当前模型没有公布可用思考等级，未发送请求".into());
                }
                if !choices.iter().any(|choice| choice["value"] == reasoning) {
                    let available = choices.iter().filter_map(|choice| choice["value"].as_str()).collect::<Vec<_>>().join("、");
                    return Err(format!("Antigravity 当前模型不支持 {reasoning}，可用等级：{available}，未发送请求"));
                }
            }
            cmd.args(["--effort", reasoning]);
        },
        "pi" => { cmd.args(["--thinking", reasoning]); },
        // Codex receives this through its isolated config.toml. Other
        // providers have no verified project-level reasoning argument.
        _ => {}
    }
    Ok(())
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
    configure_project_reasoning(&mut cmd, &route)?;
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
            let model = model_for_project_request(&route, &selected);
            model_arg(&mut cmd, &model);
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
    #[test]
    fn project_reasoning_uses_existing_runtime_arguments() {
        for reasoning in ["low", "medium", "high", "xhigh"] {
            let mut command = Command::new("agent");
            let route = Route {
                id: "agy-reasoning".into(),
                via_magpie: false,
                engine: "antigravity".into(),
                base: String::new(),
                model: "gemini-4-neon-high".into(),
                auth: "bearer".into(),
                reasoning: Some(reasoning.into()),
            };
            configure_project_reasoning(&mut command, &route).unwrap();
            let args = command.get_args().map(|value| value.to_string_lossy().into_owned()).collect::<Vec<_>>();
            assert_eq!(args, vec!["--effort", reasoning]);
        }
    }

    #[test]
    fn antigravity_reasoning_catalog_uses_only_real_variants_for_each_model() {
        let rows = catalog::parse_agy(
            "gemini-4-neon-low\tGemini Neon (Low)\n\
             gemini-4-neon-high\tGemini Neon (High)\n\
             gemini-helium-medium\tGemini Helium (Medium)\n\
             gemini-helium-high\tGemini Helium (High)\n\
             gemini-helium-xhigh\tGemini Helium (XHigh)\n\
             claude-opus-5-5-low\tClaude Opus 5.5 (Low)\n\
             claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)\n\
             claude-opus-5-5-high\tClaude Opus 5.5 (High)\n\
             gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
        );
        let neon = antigravity_reasoning_choices(Some("gemini-4-neon-high"), &rows);
        assert_eq!(
            neon.iter().filter_map(|item| item["value"].as_str()).collect::<Vec<_>>(),
            vec!["low", "high"],
        );
        let helium_base = antigravity_reasoning_choices(Some("gemini-helium"), &rows);
        assert_eq!(
            helium_base.iter().filter_map(|item| item["value"].as_str()).collect::<Vec<_>>(),
            vec!["medium", "high", "xhigh"],
        );
        let helium_selected = antigravity_reasoning_choices(Some("gemini-helium-high"), &rows);
        assert_eq!(
            helium_selected.iter().filter_map(|item| item["value"].as_str()).collect::<Vec<_>>(),
            vec!["medium", "high", "xhigh"],
        );
        let opus = antigravity_reasoning_choices(Some("claude-opus-5-5-high"), &rows);
        assert_eq!(
            opus.iter().filter_map(|item| item["value"].as_str()).collect::<Vec<_>>(),
            vec!["low", "medium", "high"],
        );
        assert!(!opus.iter().any(|item| item["value"] == "xhigh" || item["value"] == "max"));
        assert!(antigravity_reasoning_choices(Some("gemini-pro-orchestrator-neon"), &rows).is_empty());
    }

    #[test]
    fn antigravity_effort_request_uses_base_model_and_rejects_unpublished_level() {
        assert_eq!(effort_suffix("claude-opus-5-5-high"), Some(("claude-opus-5-5", "high")));
        let route_for_mapping = Route {
            id: "agy-opus-mapping".into(),
            via_magpie: false,
            engine: "antigravity".into(),
            base: String::new(),
            model: "claude-opus-5-5-high".into(),
            auth: "client".into(),
            reasoning: Some("high".into()),
        };
        assert_eq!(model_for_project_request(&route_for_mapping, "claude-opus-5-5-high"), "claude-opus-5-5");
        let mut command = Command::new("agent");
        let route = Route {
            id: "agy-opus".into(),
            via_magpie: false,
            engine: "antigravity".into(),
            base: String::new(),
            model: "claude-opus-5-5-high".into(),
            auth: "client".into(),
            reasoning: Some("ultra".into()),
        };
        // Model-specific catalog validation is performed before a real launch.
        // This unit check covers the protocol-level argument gate without
        // issuing a provider request.
        assert!(configure_project_reasoning(&mut command, &route).is_err());
    }
}
