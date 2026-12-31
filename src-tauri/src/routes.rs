use crate::{
    agents,
    workbuddy::{check, client, Message},
};
use serde::Deserialize;
use serde_json::{json, Value};

fn valid_reasoning(engine: &str, value: &str) -> bool {
    match engine {
        "claude" => matches!(value, "low" | "medium" | "high" | "xhigh" | "max" | "ultracode"),
        "codex" => matches!(value, "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"),
        "pi" => matches!(value, "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"),
        "antigravity" => matches!(value, "low" | "medium" | "high" | "xhigh" | "max"),
        _ => false,
    }
}

pub const MAGPIE: &str = "http://127.0.0.1:3425/v1";
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    pub id: String,
    #[serde(default)]
    pub via_magpie: bool,
    pub engine: String,
    pub base: String,
    pub model: String,
    pub auth: String,
    #[serde(default)]
    pub reasoning: Option<String>,
}
impl Route {
    pub fn native(&self) -> bool {
        self.auth == "client"
    }
    pub fn magpie(&self) -> bool {
        self.via_magpie || (self.auth == "none" && self.matches_gateway(MAGPIE))
    }
    fn matches_gateway(&self, base: &str) -> bool {
        self.base
            == if matches!(self.engine.as_str(), "claude" | "antigravity" | "gemini") {
                base.trim_end_matches("/v1")
            } else {
                base
            }
    }
    pub fn verify(&self) -> Result<(), String> {
        if let Some(reasoning) = self.reasoning.as_deref() {
            if !valid_reasoning(&self.engine, reasoning) {
                return Err("此模型来源不接受所选思考等级".into());
            }
        }
        if self.id.len() > 80
            || self.id.is_empty()
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || !agents::discovery::valid_id(&self.model, self.native())
            || (self.engine != "direct"
                && !agents::discovery::ENGINES.contains(&self.engine.as_str()))
        {
            return Err("请选择支持的客户端，并检查模型 ID。".into());
        }
        if self.native() {
            if self.via_magpie
                || !self.base.is_empty()
                || self.engine == "direct"
                || (matches!(self.engine.as_str(), "zcode" | "dsh") && self.model != "@default")
            {
                return Err("本机模式跟随客户端配置。需指定该模型时请选择供应商接口。".into());
            }
            return Ok(());
        }
        if !agents::custom_engine(&self.engine) || self.model == "@default" {
            return Err("此客户端请使用本机登录及模型设置".into());
        }
        let url = reqwest::Url::parse(&self.base).map_err(|_| "地址不合法")?;
        let local = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
        if self.via_magpie && (!local || self.auth != "none" || url.scheme() != "http") {
            return Err("Magpie 免登录通道必须使用本机回环地址，不能传入账号或密钥。".into());
        }
        let google = matches!(self.engine.as_str(), "antigravity" | "gemini");
        if !(url.scheme() == "https" || local && url.scheme() == "http")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || self.base.ends_with('/')
            || self.base.len() > 400
            || self.base.chars().any(|ch| {
                ch.is_control()
                    || ch.is_whitespace()
                    || matches!(ch, '"' | '\'' | '\\' | '$' | '{' | '}' | '\x60')
            })
            || !matches!(self.auth.as_str(), "none" | "bearer" | "key" | "gemini")
            || (self.auth != "none" && google != (self.auth == "gemini"))
            || self.auth == "none" && !local
            || self.auth == "key" && self.engine != "claude"
        {
            return Err("请检查地址和认证。远程服务需要 HTTPS 和密钥。".into());
        }
        if self.engine == "claude" && self.base.ends_with("/v1") {
            return Err("Claude Code 需要服务根地址，请移除末尾 /v1".into());
        }
        if google
            && (self.base.ends_with("/v1")
                || self.base.ends_with("/v1beta")
                || self.model.starts_with("models/")
                || self.model.contains("/models/"))
        {
            return Err("请使用 Gemini 服务根地址，模型 ID 不需要 models/ 前缀。".into());
        }
        if local && url.port() == Some(3425) && self.auth == "none" && !self.magpie() {
            return Err("本机 Magpie 请选择 Magpie 来源，使用标准回环地址。".into());
        }
        Ok(())
    }
    fn credential(&self) -> Result<keyring::Entry, String> {
        self.verify()?;
        keyring::Entry::new(
            &format!(
                "AgentsChat:{}:{}:{}:{}",
                self.id, self.engine, self.auth, self.base
            ),
            "provider",
        )
        .map_err(|_| "无法访问系统凭据库".into())
    }
}

#[tauri::command]
pub fn route_secret(route: Route, secret: Option<String>) -> Result<(), String> {
    route.verify()?;
    if matches!(route.auth.as_str(), "client" | "none") {
        return if secret.is_none() {
            Ok(())
        } else {
            Err("此模式无需保存密钥".into())
        };
    }
    let entry = route.credential()?;
    if let Some(value) = secret {
        if value.trim().is_empty() || value.len() > 1200 || value.contains(['\r', '\n']) {
            return Err("密钥格式无效".into());
        }
        entry
            .set_password(&value)
            .map_err(|_| "凭据保存失败".into())
    } else {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            _ => Err("凭据删除失败".into()),
        }
    }
}

#[tauri::command]
pub async fn credential_status(routes: Vec<Route>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut states = json!({});
        for r in routes.into_iter().take(256) {
            if !matches!(r.auth.as_str(), "none" | "client") && r.verify().is_ok() {
                let present = r
                    .credential()
                    .ok()
                    .and_then(|entry| entry.get_password().ok())
                    .is_some_and(|secret| !secret.is_empty());
                states[&r.id] = json!(present);
            }
        }
        states
    })
    .await
    .map_err(|_| "无法检查系统凭据".into())
}
pub(crate) fn named_models(data: &Value) -> Result<Vec<String>, String> {
    let mut list = vec![];
    for item in data["data"].as_array().ok_or("无法识别模型目录")? {
        let Some(id) = item["id"].as_str() else {
            continue;
        };
        let Some((owner, name)) = id.split_once('/') else {
            continue;
        };
        if !owner.eq_ignore_ascii_case("auto")
            && !name.is_empty()
            && item["owned_by"] == owner
            && agents::discovery::valid_id(id, false)
            && !list.iter().any(|v| v == id)
        {
            list.push(id.to_string());
        }
    }
    Ok(list)
}
#[tauri::command]
pub async fn magpie_models() -> Result<Vec<String>, String> {
    models_at(&agents::proxy::endpoint()).await
}
async fn models_at(address: &str) -> Result<Vec<String>, String> {
    let data = crate::workbuddy::read(
        crate::workbuddy::magpie_auth(client(6)?.get(format!("{address}/models")))
            .send()
            .await,
    )
    .await?;
    named_models(&data)
}
#[tauri::command]
pub async fn route_chat(
    route: Route,
    messages: Vec<Message>,
    request_id: Option<String>,
    images: Option<Vec<crate::pictures::Upload>>,
    room_id: Option<String>,
) -> Result<String, String> {
    let _guard = crate::collaboration::limits::chat(
        &crate::collaboration::limits::account(&route),
        &route.model,
    )?;
    let chat = crate::live::Chat::register(request_id, room_id)?;
    let result = async {
        check(&messages)?;
        let pictures = crate::pictures::Pictures::prepare(&route, images).await?;
        infer(
            route,
            messages,
            chat.stop.clone(),
            chat.live.clone(),
            pictures,
        )
        .await
    }
    .await;
    chat.finish(result)
}

// Every project inference already holds a scheduler lease. Interactive chat
// acquires the same owner lock above. Neither path can change the route.
pub(crate) async fn infer(
    route: Route,
    messages: Vec<Message>,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    live: crate::live::Live,
    pictures: crate::pictures::Pictures,
) -> Result<String, String> {
    let pending = async {
        loop {
            if stop.load(std::sync::atomic::Ordering::Acquire) {
                break;
            }
            live.probe();
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    };
    let key = tokio::select! {
        _ = pending => return Err("已停止请求".into()),
        key = prepare(&route, &messages, &stop) => key?,
    };
    let answer = if route.engine == "direct" {
        let request = crate::generation::generate(&route, &messages, &key, &live, &pictures);
        tokio::pin!(request);
        loop {
            if stop.load(std::sync::atomic::Ordering::Acquire) {
                return Err("已停止请求".into());
            }
            live.probe();
            tokio::select! {
                result = &mut request => break result?,
                _ = tokio::time::sleep(std::time::Duration::from_millis(100)) => (),
            }
        }
    } else {
        // Wait for the managed process tree to be reaped before dropping its lease.
        tauri::async_runtime::spawn_blocking(move || {
            agents::launch(route, messages, key, stop, live, pictures)
        })
        .await
        .map_err(|_| "执行 Agent 异常退出")??
    };
    let visible = crate::live::public_text(&answer);
    if visible.trim().is_empty() {
        return Err("未返回公开答复".into());
    }
    Ok(visible)
}

async fn prepare(
    route: &Route,
    messages: &[Message],
    stop: &std::sync::atomic::AtomicBool,
) -> Result<String, String> {
    crate::workbuddy::check_envelope(messages)?;
    route.verify()?;
    if route.magpie() {
        let mut current = agents::proxy::inspect_magpie().await?;
        // A catalog GET may time out under load. Retry only discovery and
        // validate the effective endpoint again. Never replay an inference POST.
        if current.status == "offline" && route.matches_gateway(&current.base) {
            tokio::time::sleep(std::time::Duration::from_millis(450)).await;
            if stop.load(std::sync::atomic::Ordering::Acquire) {
                return Err("已停止请求".into());
            }
            current = agents::proxy::inspect_magpie().await?;
        }
        if !route.matches_gateway(&current.base) {
            return Err("Magpie 地址已更改。请重新检测后选择新通道。".into());
        }
        match current.status {
            "online" => (),
            "auth" => {
                return Err(
                    "Magpie 需要网关认证。请使用带密钥的自定义 API 或核对本机网关设置。".into(),
                )
            }
            "offline" => {
                return Err("两次查询 Magpie 模型目录均无响应。请检查本机服务并重新检测。".into())
            }
            _ => return Err("无法读取 Magpie 目录，请重新检测。".into()),
        }
        if route.id.starts_with("linked-")
            && current
                .bindings
                .get(&route.engine)
                .and_then(|b| b.resolved.as_ref())
                != Some(&route.model)
        {
            return Err("代理绑定已变化，请重新检测后新建会话。".into());
        }
        if !current.models.contains(&route.model) {
            return Err("Magpie 目录中没有此供应商的指定模型。请重新检测".into());
        }
    }
    if stop.load(std::sync::atomic::Ordering::Acquire) {
        return Err("已停止请求".into());
    }
    let key = if matches!(route.auth.as_str(), "none" | "client") {
        String::new()
    } else {
        route
            .credential()?
            .get_password()
            .map_err(|_| "凭据不可用，请重新配置")?
    };
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn route(engine: &str, model: &str, auth: &str, base: &str) -> Route {
        Route {
            id: "test-1".into(),
            via_magpie: false,
            engine: engine.into(),
            model: model.into(),
            auth: auth.into(),
            base: base.into(),
            reasoning: None,
        }
    }
    #[test]
    fn explicit_catalog_only() {
        let data = json!({"data":[{"id":"auto/model","owned_by":"auto"},{"id":"z/model","owned_by":"bad"},{"id":"m/id","owned_by":"m"},{"id":"m/id","owned_by":"m"}]});
        assert_eq!(named_models(&data).unwrap(), vec!["m/id"]);
    }
    #[test]
    fn reasoning_is_validated_without_changing_the_model_route() {
        let mut selected = route("codex", "gpt-6.3-astra", "client", "");
        selected.reasoning = Some("high".into());
        assert!(selected.verify().is_ok());
        selected.reasoning = Some("made-up".into());
        assert!(selected.verify().is_err());
    }
    #[test]
    fn native_and_gateway_are_distinct() {
        let authenticated = route("direct", "owner/model", "bearer", MAGPIE);
        assert!(authenticated.verify().is_ok() && !authenticated.magpie());
        assert!(route("codex", "gpt-6.1-sol", "client", "").verify().is_ok());
        assert!(route("antigravity", "Gemini 4 Neon (High)", "client", "")
            .verify()
            .is_ok());
        for r in [
            route("direct", "model", "client", ""),
            route("zcode", "glm", "client", ""),
            route("custom", "id", "client", ""),
            route("workbuddy", "--help", "client", ""),
            route("codex", "id", "client", MAGPIE),
            route("dsh", "abc", "none", "https://example.com/v1"),
            route("codex", "abc", "bearer", "http://example.com/v1"),
            route("claude", "id", "key", "https://example.org/v1"),
            route("qwen", "@default", "bearer", MAGPIE),
            route("codex", "id", "none", "http://localhost:3425/v1"),
        ] {
            assert!(r.verify().is_err())
        }
        for e in agents::discovery::ENGINES {
            assert!(route(e, "@default", "client", "").verify().is_ok());
            if agents::custom_engine(e) {
                let base = if matches!(e, "claude" | "antigravity" | "gemini") {
                    "http://127.0.0.1:3425"
                } else {
                    MAGPIE
                };
                assert!(route(e, "workbuddy/glm-5.3-flash", "none", base)
                    .verify()
                    .is_ok())
            }
        }
    }
}
