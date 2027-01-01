use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::OnceLock, time::Duration};
use tauri::Emitter;

static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

pub(crate) fn emit_event<T: Serialize + Clone>(event: &str, payload: T) {
    if let Some(handle) = APP_HANDLE.get() {
        let _ = handle.emit(event, payload);
    }
}

pub const MODELS: [&str; 2] = ["workbuddy/deepseek-v4.1-flash", "workbuddy/glm-5.3-flash"];

pub fn generation_client() -> Result<reqwest::Client, String> {
    client_builder()
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .map_err(|_| "无法初始化模型连接".into())
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
}

/// Add the local Magpie gateway credential when the user has enabled gateway
/// authentication. The value is read only from the process environment and is
/// never returned to the webview or written to project files.
pub fn magpie_auth(request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    let key = std::env::var("MAGPIE_API_KEY")
        .ok()
        .or_else(|| std::env::var("MAGPIE_KEY").ok())
        .filter(|v| !v.trim().is_empty());
    match key {
        Some(value) => request.bearer_auth(value),
        None => request,
    }
}

pub fn client(seconds: u64) -> Result<reqwest::Client, String> {
    client_builder()
        .timeout(Duration::from_secs(seconds))
        .build()
        .map_err(|_| "无法初始化本机连接".into())
}

pub async fn read(response: reqwest::Result<reqwest::Response>) -> Result<Value, String> {
    let response = response.map_err(|e| {
        if e.is_timeout() {
            "请求超时"
        } else {
            "无法连接本机 Magpie"
        }
    })?;
    if !response.status().is_success() {
        return Err(format!("Magpie HTTP {}", response.status()));
    }
    response
        .json()
        .await
        .map_err(|_| "Magpie 未返回有效 JSON".into())
}

#[tauri::command]
pub async fn workbuddy_models() -> Result<Vec<String>, String> {
    workbuddy_models_at(&crate::agents::proxy::endpoint()).await
}
async fn workbuddy_models_at(base: &str) -> Result<Vec<String>, String> {
    let data = read(
        magpie_auth(client(5)?.get(format!("{base}/models")))
            .send()
            .await,
    )
    .await?;
    let items = data["data"].as_array().ok_or("无法识别模型列表")?;
    Ok(MODELS
        .iter()
        .filter(|id| {
            items
                .iter()
                .any(|m| m["owned_by"] == "workbuddy" && m["id"].as_str() == Some(**id))
        })
        .map(|id| id.to_string())
        .collect())
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Message {
    pub role: String,
    pub content: String,
}

pub fn check(messages: &[Message]) -> Result<(), String> {
    check_envelope(messages)?;
    if messages.iter().any(|m| m.content.chars().count() > 20000) {
        return Err("消息无效或过长".into());
    }
    Ok(())
}

// Workflow inputs have a separate, optional token budget. The interactive
// entry points retain their existing per-message limits.
pub(crate) fn check_envelope(messages: &[Message]) -> Result<(), String> {
    if messages.is_empty()
        || messages.len() > 32
        || messages.iter().any(|m| {
            !matches!(m.role.as_str(), "system" | "user" | "assistant")
                || m.content.trim().is_empty()
        })
    {
        return Err("消息无效或过长".into());
    }
    Ok(())
}

#[tauri::command]
async fn workbuddy_chat(model: String, messages: Vec<Message>) -> Result<Value, String> {
    let _guard = crate::collaboration::limits::chat("magpie:workbuddy", &model)?;
    check(&messages)?;
    let base = crate::agents::proxy::endpoint();
    if base != crate::routes::MAGPIE {
        return Err("Magpie 地址已更改。请重新检测后选择新通道。".into());
    }
    if !workbuddy_models_at(&base).await?.contains(&model) {
        return Err("模型不在 WorkBuddy 目录中".into());
    }
    let data = read(
        magpie_auth(generation_client()?.post(format!("{base}/chat/completions")))
            .json(&json!({"model":model,"messages":messages,"stream":false}))
            .send()
            .await,
    )
    .await?;
    let actual = data["model"].as_str().ok_or("未返回模型名")?;
    if actual != model && Some(actual) != model.strip_prefix("workbuddy/") {
        return Err("模型不匹配".into());
    }
    Ok(
        json!({"model":actual,"usage":{"total_tokens":data["usage"]["total_tokens"]},
      "choices":[{"message":{"content":data["choices"][0]["message"]["content"]},"finish_reason":data["choices"][0]["finish_reason"]}]}),
    )
}

// Isolate this milestone from CrewVela's original profile, updater and agent tools.
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let _ = APP_HANDLE.set(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            crate::rooms_store::rooms_store_load,
            crate::rooms_store::rooms_store_save,
            crate::collaboration::choose_project,
            crate::collaboration::project_info,
            crate::collaboration::brief::flow_notebook,
            crate::collaboration::brief::flow_note,
            crate::collaboration::brief::flow_check_clear_notes,
            crate::collaboration::brief::flow_clear_notes,
            crate::collaboration::flow_plan,
            crate::collaboration::flow_restore_plan,
            crate::collaboration::flow_resume,
            crate::collaboration::flow_status,
            crate::collaboration::flow_reasoning,
            crate::collaboration::flow_message,
            crate::collaboration::flow_receipt,
            crate::collaboration::flow_live,
            crate::live::monitor_config,
            crate::live::route_live,
            crate::live::route_chat_result,
            crate::live::route_chat_ack,
            crate::live::route_cancel,
            crate::live::interrupted::read_interrupted_output,
            crate::live::interrupted::clear_interrupted_output,
            crate::collaboration::flow_action,
            crate::collaboration::flow_acceptance,
            crate::collaboration::modules::flow_scope,
            crate::collaboration::flow_resolve,
            crate::collaboration::flow_diff,
            crate::collaboration::open_local_project_directory,
            workbuddy_models,
            workbuddy_chat,
            crate::routes::route_secret,
            crate::agents::available_agents,
            crate::agents::cli_session_model_options,
            crate::agents::install::agent_install_docs,
            crate::agents::install::open_agent_console,
            crate::agents::install::install_agent,
            crate::agents::install::cancel_agent_install,
            crate::agents::inspect_agent,
            crate::agents::proxy::inspect_magpie,
            crate::routes::credential_status,
            crate::routes::magpie_models,
            crate::routes::route_chat
        ])
        .build(tauri::generate_context!())
        .expect("AgentsChat 启动失败")
        .run(|_, event| {
            // A WebView reload or a cancelled close must keep following the
            // same requests. Exit is emitted once, after the last window closes.
            if matches!(event, tauri::RunEvent::Exit) {
                if let Err(error) = crate::live::interrupted::save_on_exit() {
                    eprintln!("{error}");
                }
            }
        });
}
