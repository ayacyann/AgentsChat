//! agy --input-format stream-json rejects non-text blocks. Use an isolated
//! ACP session only for native image requests, never as a retry after sending.
use super::{config, effort_suffix, orchestrator, response, stdio_rpc::Session};
use crate::{live::Live, pictures::Pictures, routes::Route};
use serde_json::{json, Value};
use std::{
    path::Path,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const UNCONFIRMED: &str =
    "Antigravity 图片通道未确认所选模型或思考等级，未发送图片。请核对客户端或改用支持图片的主控";
const UNSUPPORTED: &str =
    "当前 Antigravity 客户端未提供图片会话，未发送图片。请更新客户端或更换主控";

fn current<'a>(session: &'a Value, key: &str) -> Option<&'a str> {
    session["configOptions"]
        .as_array()?
        .iter()
        .find(|entry| entry["id"] == key)?["currentValue"]
        .as_str()
}

fn matches_orchestrator(session: &Value, selected: &str) -> bool {
    let Some(id) = current(session, "model") else {
        return false;
    };
    if !orchestrator::selector(id) {
        return false;
    }
    let variant = |name: &str| match name.to_ascii_lowercase().as_str() {
        "gemini-pro-orchestrator-neon" | "orchestrator (neon)" => Some("neon"),
        "gemini-pro-orchestrator" | "orchestrator (carbon)" => Some("carbon"),
        _ => None,
    };
    variant(selected).is_some() && variant(id) == variant(selected)
}

pub(super) fn ask(
    cmd: &mut Command,
    task: &Path,
    route: &Route,
    prompt: &str,
    pictures: &Pictures,
    stop: &AtomicBool,
    live: &Live,
) -> Result<String, String> {
    let selected = if orchestrator::native(route) {
        Some(orchestrator::check_client(
            orchestrator::client_home().as_deref(),
        )?)
    } else {
        None
    };
    let mut settings: Value =
        serde_json::from_str(config::AGY_PERMISSIONS).map_err(|_| UNSUPPORTED)?;
    settings["toolPermission"] = json!("request-review");
    settings["enableTerminalSandbox"] = json!(true);
    cmd.arg("--settings").arg(settings.to_string()).args([
        "acp",
        "--stdio",
        "--sandbox",
        "--include-default-customizations=false",
    ]);
    let mut client = Session::start(cmd, "Antigravity")?;
    live.connected(true);
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut request = |id: u32, method: &str, params: Value| -> Result<Value, String> {
        client.send(json!({"jsonrpc":"2.0","method":method,"id":id,"params":params}))?;
        loop {
            let v = client.next(stop, live, Some(deadline))?;
            if v["id"] == id {
                if !v["error"].is_null() {
                    return Err(if id < 3 { UNSUPPORTED } else { UNCONFIRMED }.into());
                }
                return Ok(v["result"].clone());
            }
        }
    };
    let init = request(
        1,
        "initialize",
        json!({
            "protocolVersion":1, "clientCapabilities":{},
            "clientInfo":{"name":"agentschat","version":env!("CARGO_PKG_VERSION")}
        }),
    )?;
    if init["protocolVersion"] != 1
        || init["agentCapabilities"]["promptCapabilities"]["image"] != true
    {
        return Err(UNSUPPORTED.into());
    }
    let mut session = request(2, "session/new", json!({"cwd":task,"mcpServers":[]}))?;
    let id = session["sessionId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(UNSUPPORTED)?
        .to_owned();
    if let Some(name) = selected {
        // The client owns both roles. Never substitute a default assistant
        // or reconfigure either role to make an attachment go through.
        if !matches_orchestrator(&session, &name) {
            return Err(UNCONFIRMED.into());
        }
    } else {
        let (model, suffix) = effort_suffix(&route.model)
            .map(|(m, e)| (m, Some(e)))
            .unwrap_or((&route.model, None));
        let effort = route.reasoning.as_deref().or(suffix);
        for (number, key, choice) in [
            (3, "model", (model != "@default").then_some(model)),
            (4, "thought_level", effort),
        ] {
            let Some(choice) = choice else { continue };
            if current(&session, key) == Some(choice) {
                continue;
            }
            session = request(
                number,
                "session/set_config_option",
                json!({
                    "sessionId":id, "configId":key,"value":choice
                }),
            )?;
        }
        let actual = current(&session, "model").ok_or(UNCONFIRMED)?;
        if (model != "@default" && model != actual)
            || effort.is_some_and(|e| current(&session, "thought_level") != Some(e))
        {
            return Err(UNCONFIRMED.into());
        }
    }
    if stop.load(Ordering::Acquire) {
        return Err("已取消".into());
    }
    live.note("Antigravity 已确认图片输入和模型，正在发送");
    client.send(json!({"jsonrpc":"2.0","method":"session/prompt","id":5,
        "params":{"sessionId":id,"prompt":pictures.acp(prompt)}}))?;
    live.measure(|m| m.sent = true);
    let mut answer = String::new();
    loop {
        let frame = client.next(stop, live, None)?;
        if frame["id"] == 5 {
            if !frame["error"].is_null() {
                return Err(response::failure(&frame["error"].to_string(), true));
            }
            let result = &frame["result"];
            live.measure(|m| m.acp(&result["usage"]));
            if result["stopReason"] != "end_turn" || answer.trim().is_empty() {
                return Err("Antigravity 图片会话未返回完整的最终答复，未自动重发".into());
            }
            return Ok(answer);
        }
        if frame["method"] != "session/update" || frame["params"]["sessionId"] != id {
            continue;
        }
        live.activity();
        let update = &frame["params"]["update"];
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") if update["content"]["type"] == "text" => {
                let part = update["content"]["text"].as_str().unwrap_or_default();
                live.delta(part);
                answer.push_str(part);
            }
            Some("tool_call" | "tool_call_update") => {
                return Err("图片会话请求了工具，已停止且未授权".into())
            }
            _ => (),
        }
    }
}
