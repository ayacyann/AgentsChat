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

const PREFLIGHT: &str = "Antigravity 图片预检未通过，未发送图片。";
const UNCONFIRMED: &str = "客户端未确认所选模型或思考等级，请核对客户端配置。";
const UNSUPPORTED: &str = "客户端未提供图片会话，请更新客户端或更换主控。";
const NO_ORCHESTRATOR: &str =
    "图片会话未确认客户端所选的编排模式。可在「设置 → 更多设置」中允许规划主模型处理图片，或更换主控。";
const NO_PLANNER: &str = "无法从图片通道的模型目录唯一确认客户端的规划模型和思考等级，请在 agy 的 /model 核对设置或更换主控。";
const CONFLICT: &str = "图片会话与客户端的编排配置不一致，未切换模型。请重新检查客户端配置。";

// Only errors produced before the first session/prompt write carry this
// marker. Once that write starts a missing acknowledgement is ambiguous.
pub(crate) fn is_image_preflight_error(reason: &str) -> bool {
    // Long inputs can have already used text-only extraction calls. Only
    // the final merge carries pictures, so this describes that upload only.
    reason
        .strip_prefix("分段汇总 · ")
        .unwrap_or(reason)
        .starts_with(PREFLIGHT)
}

fn option<'a>(session: &'a Value, key: &str) -> Option<&'a Value> {
    session["configOptions"]
        .as_array()?
        .iter()
        .find(|entry| entry["id"] == key)
}

fn current<'a>(session: &'a Value, key: &str) -> Option<&'a str> {
    option(session, key)?["currentValue"]
        .as_str()
        .filter(|s| !s.is_empty())
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn confirms_orchestrator(session: &Value, model: &str) -> Result<bool, &'static str> {
    let reported = [
        current(session, "model"),
        session["models"]["currentModelId"].as_str(),
    ];
    let exact = |id: &str| orchestrator::canonical_model(id) == Some(model);
    if !reported.into_iter().flatten().any(exact) {
        return Ok(false);
    }
    // Some clients return both the modern config and the legacy model
    // snapshot. A contradiction is not permission to pick a different role.
    if reported.into_iter().flatten().all(exact) {
        Ok(true)
    } else {
        Err(CONFLICT)
    }
}

#[derive(Debug, PartialEq)]
enum Target {
    Current,
    Select(String),
    Legacy(String),
    Planner(String),
}

// Resolve only from the ACP session receiving this prompt. The ordinary
// 'agy models' list can include entries unavailable in this transport.
fn target(
    session: &Value,
    model: &str,
    planner: Option<&str>,
    allow_planner: bool,
) -> Result<Target, &'static str> {
    if confirms_orchestrator(session, model)? {
        return Ok(Target::Current);
    }
    let native = |item: &Value, field: &str| -> Result<Option<String>, &'static str> {
        let id = item[field].as_str().unwrap_or_default();
        let name = item["name"]
            .as_str()
            .and_then(orchestrator::canonical_model);
        let canonical = orchestrator::canonical_model(id);
        if name == Some(model) && canonical != name
            || canonical == Some(model) && name.is_some() && name != canonical
        {
            return Err(CONFLICT);
        }
        Ok((canonical == Some(model)).then(|| id.to_owned()))
    };
    if let Some(models) = option(session, "model") {
        for item in rows(&models["options"]) {
            if let Some(id) = native(item, "value")? {
                return Ok(Target::Select(id));
            }
        }
    }
    for item in rows(&session["models"]["availableModels"]) {
        if let Some(id) = native(item, "modelId")? {
            return Ok(Target::Legacy(id));
        }
    }
    if [
        current(session, "model"),
        session["models"]["currentModelId"].as_str(),
    ]
    .into_iter()
    .flatten()
    .any(orchestrator::selector)
    {
        return Err(CONFLICT);
    }
    if !allow_planner {
        return Err(NO_ORCHESTRATOR);
    }
    // agy stores role labels such as "Gemini 4 Neon (XHigh)" as well as
    // literal IDs. Resolve against full, effort-specific entries, never
    // the default base model or an approximation of the configured label.
    let planner = planner.ok_or(NO_PLANNER)?;
    let mut candidates = rows(&session["models"]["availableModels"]).filter_map(|entry| {
        let id = entry["modelId"].as_str()?;
        (id == planner || entry["name"] == planner).then_some(id)
    });
    let id = candidates.next().ok_or(NO_PLANNER)?;
    if candidates.any(|other| other != id) {
        return Err(NO_PLANNER);
    }
    let (base, level) = effort_suffix(id).ok_or(NO_PLANNER)?;
    if orchestrator::selector(base) || base.starts_with('@') {
        return Err(NO_PLANNER);
    }
    if let Some((_, label)) = planner.strip_suffix(')').and_then(|s| s.rsplit_once(" (")) {
        if !label.eq_ignore_ascii_case(level) {
            return Err(NO_PLANNER);
        }
    }
    Ok(Target::Planner(id.to_owned()))
}

fn prepare(
    cmd: &mut Command,
    task: &Path,
    route: &Route,
    allow_planner: bool,
    stop: &AtomicBool,
    live: &Live,
) -> Result<(Session, String, bool), String> {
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
        // Legacy set_model can acknowledge with {} followed by a scoped
        // notification. Require both success and a positive model report.
        let mut ack = false;
        let mut updated = None;
        loop {
            let v = client.next(stop, live, Some(deadline))?;
            if v["id"] == id {
                if !v["error"].is_null() {
                    return Err(if id < 3 { UNSUPPORTED } else { UNCONFIRMED }.into());
                }
                if method != "session/set_model"
                    || current(&v["result"], "model").is_some()
                    || v["result"]["models"]["currentModelId"].is_string()
                {
                    return Ok(v["result"].clone());
                }
                ack = true;
            }
            if method == "session/set_model"
                && v["method"] == "session/update"
                && v["params"]["sessionId"] == params["sessionId"]
            {
                let update = &v["params"]["update"];
                match update["sessionUpdate"].as_str() {
                    Some("config_option_update") if current(update, "model").is_some() => {
                        updated = Some(update.clone())
                    }
                    Some("current_model_update") => {
                        updated =
                            Some(json!({"models":{"currentModelId":update["currentModelId"]}}))
                    }
                    _ => (),
                }
            }
            if ack {
                if let Some(evidence) = updated {
                    return Ok(evidence);
                }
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
    let target = if let Some(selection) = &selected {
        target(
            &session,
            selection.model,
            selection.planner.as_deref(),
            allow_planner,
        )?
    } else {
        Target::Current
    };
    let planner = matches!(target, Target::Planner(_));
    if planner || selected.is_none() {
        let model_id = if let Target::Planner(id) = &target {
            id
        } else {
            &route.model
        };
        let (model, suffix) = effort_suffix(model_id)
            .map(|(m, e)| (m, Some(e)))
            .unwrap_or((model_id, None));
        // Ignore legacy seat overrides in orchestration mode: the planner's
        // effort is part of the exact role selected in the native client.
        let effort = if planner {
            suffix
        } else {
            route.reasoning.as_deref().or(suffix)
        };
        for (number, key, choice) in [
            (3, "model", (model != "@default").then_some(model)),
            (4, "thought_level", effort),
        ] {
            let Some(choice) = choice else { continue };
            if current(&session, key) == Some(choice) {
                continue;
            }
            if planner
                && !option(&session, key)
                    .is_some_and(|o| rows(&o["options"]).any(|v| v["value"] == choice))
            {
                return Err(NO_PLANNER.into());
            }
            session = request(
                number,
                "session/set_config_option",
                json!({"sessionId":id,"configId":key,"value":choice}),
            )?;
        }
        let actual = current(&session, "model").ok_or(UNCONFIRMED)?;
        if (model != "@default" && actual != model)
            || effort.is_some_and(|e| current(&session, "thought_level") != Some(e))
            || (planner
                && session["models"]["currentModelId"]
                    .as_str()
                    .is_some_and(|id| id != model_id))
        {
            return Err(UNCONFIRMED.into());
        }
    } else if let Some(selection) = &selected {
        session = match target {
            Target::Current => session,
            Target::Select(value) => request(
                3,
                "session/set_config_option",
                json!({"sessionId":id,"configId":"model","value":value}),
            )?,
            Target::Legacy(value) => request(
                3,
                "session/set_model",
                json!({"sessionId":id,"modelId":value}),
            )?,
            Target::Planner(_) => unreachable!(),
        };
        if !confirms_orchestrator(&session, selection.model)? {
            return Err(UNCONFIRMED.into());
        }
    }
    if let Some(selection) = selected {
        if selection != orchestrator::check_client(orchestrator::client_home().as_deref())? {
            return Err(CONFLICT.into());
        }
    }
    Ok((client, id, planner))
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
    let prepared = prepare(cmd, task, route, pictures.allow_planner(), stop, live);
    if stop.load(Ordering::Acquire) {
        return Err("已取消".into());
    }
    let (mut client, id, planner) = prepared.map_err(|reason| format!("{PREFLIGHT}{reason}"))?;
    live.note(if planner {
        "按图片设置使用客户端配置的规划主模型和原思考等级，不调用编排子模型"
    } else {
        "Antigravity 已确认图片输入和模型，正在发送"
    });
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

#[cfg(test)]
mod tests {
    use super::*;

    const NEON: &str = "gemini-pro-orchestrator-neon";
    const ROLE: &str = "Gemini 4 Neon (XHigh)";
    const ID: &str = "gemini-4-neon-xhigh";

    fn catalog() -> Value {
        json!({
            "models":{
                "currentModelId":"gemini-4-neon-high",
                "availableModels":[
                    {"modelId":"gemini-4-neon-high","name":"Gemini 4 Neon (High)"},
                    {"modelId":ID,"name":ROLE}
                ]
            },
            "configOptions":[
                {"id":"model","currentValue":"gemini-4-neon","options":[{"value":"gemini-4-neon"}]},
                {"id":"thought_level","currentValue":"high","options":[{"value":"high"},{"value":"xhigh"}]}
            ]
        })
    }

    #[test]
    fn prefer_declared_native_orchestrator_over_planner_even_with_consent() {
        let mut session = catalog();
        session["models"]["availableModels"]
            .as_array_mut()
            .unwrap()
            .push(json!({"modelId":NEON,"name":"Orchestrator (Neon)"}));
        assert_eq!(
            target(&session, NEON, Some(ROLE), true),
            Ok(Target::Legacy(NEON.into()))
        );
        session["configOptions"][0]["options"]
            .as_array_mut()
            .unwrap()
            .push(json!({"value":NEON,"name":"Orchestrator (Neon)"}));
        assert_eq!(
            target(&session, NEON, Some(ROLE), true),
            Ok(Target::Select(NEON.into()))
        );
        session["models"]["currentModelId"] = json!(NEON);
        assert_eq!(target(&session, NEON, Some(ROLE), true), Err(CONFLICT));
        session["configOptions"][0]["currentValue"] = json!("Orchestrator (Neon)");
        assert_eq!(target(&session, NEON, None, false), Ok(Target::Current));
        session["configOptions"] = Value::Null;
        assert_eq!(target(&session, NEON, None, false), Ok(Target::Current));
    }

    #[test]
    fn exact_named_planner_requires_consent_and_unambiguous_effort() {
        let mut session = catalog();
        assert_eq!(
            target(&session, NEON, Some(ROLE), false),
            Err(NO_ORCHESTRATOR)
        );
        for missing in [None, Some("Gemini 4 Neon"), Some("Gemini 4 Neon (Medium)")] {
            assert_eq!(target(&session, NEON, missing, true), Err(NO_PLANNER));
        }
        for requested in [ROLE, ID] {
            assert_eq!(
                target(&session, NEON, Some(requested), true),
                Ok(Target::Planner(ID.into()))
            );
        }
        session["models"]["availableModels"][0]["name"] = json!(ROLE);
        assert_eq!(target(&session, NEON, Some(ROLE), true), Err(NO_PLANNER));
        session["models"]["availableModels"][1] = Value::Null;
        assert_eq!(target(&session, NEON, Some(ROLE), true), Err(NO_PLANNER));
        session["configOptions"][0]["options"]
            .as_array_mut()
            .unwrap()
            .push(json!({"value":"foreign","name":"Orchestrator (Neon)"}));
        assert_eq!(target(&session, NEON, Some(ID), true), Err(CONFLICT));
    }

    #[test]
    fn only_local_preflight_marker_certifies_no_prompt_was_sent() {
        assert!(is_image_preflight_error(&format!(
            "分段汇总 · {PREFLIGHT}{NO_ORCHESTRATOR}"
        )));
        assert!(is_image_preflight_error(&format!(
            "{PREFLIGHT}{NO_ORCHESTRATOR}"
        )));
        assert!(!is_image_preflight_error(UNCONFIRMED));
        assert!(!is_image_preflight_error("会话已断开，未重新发送本次请求"));
        assert!(!is_image_preflight_error(
            "Antigravity 图片会话未返回完整的最终答复，未自动重发"
        ));
        assert!(!is_image_preflight_error(&format!("remote: {PREFLIGHT}")));
    }
}
