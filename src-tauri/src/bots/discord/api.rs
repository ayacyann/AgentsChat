use anyhow::{ensure, Context, Result};
use reqwest::{header, Method, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use tokio_tungstenite::{
    tungstenite::{
        handshake::{client::generate_key, derive_accept_key},
        protocol::{Role, WebSocketConfig},
    },
    WebSocketStream,
};

pub(super) type Socket = WebSocketStream<reqwest::Upgraded>;
const REST: &str = "https://discord.com/api/v10";
pub(super) const GATEWAY: &str = "wss://gateway.discord.gg/";

pub(super) struct Identity {
    pub id: String,
    pub username: String,
    pub application: String,
}

#[derive(Deserialize)]
struct User {
    id: String,
    username: String,
    bot: bool,
}

#[derive(Debug)]
pub(super) struct Error {
    pub status: u16,
    pub retry_after: Option<u64>,
    pub uncertain: bool,
}

pub(super) fn snowflake(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 20
        && id.bytes().all(|byte| byte.is_ascii_digit())
        && id.parse::<u64>().is_ok_and(|id| id > 0)
}

pub(super) struct Client {
    http: reqwest::Client,
    origin: String,
}

impl Client {
    pub fn new() -> Result<Self> {
        let http = crate::general_settings::configure_http_client(
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .http1_only()
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(12)),
        )
        .build()?;
        Ok(Self {
            http,
            origin: REST.into(),
        })
    }

    #[cfg(test)]
    pub fn fixture(origin: String) -> Self {
        Self {
            http: reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(4))
                .build()
                .unwrap(),
            origin,
        }
    }

    pub async fn identity(&self, token: &str) -> Result<Identity, String> {
        if token.len() > 256
            || token.split('.').count() != 3
            || token.split('.').any(|part| part.is_empty())
            || !token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
        {
            return Err("Discord Bot Token 格式无效".into());
        }
        let user = self
            .call(token, Method::GET, "/users/@me", None)
            .await
            .map_err(|error| {
                if error.status == 401 {
                    "Discord Bot Token 无效"
                } else {
                    "无法连接 Discord API，请检查网络或代理"
                }
            })?;
        let user: User = serde_json::from_value(user).map_err(|_| "无法确认 Discord 机器人身份")?;
        if !user.bot || !snowflake(&user.id) {
            return Err("请使用 Discord 机器人的 Bot Token".into());
        }
        let application = self
            .call(token, Method::GET, "/oauth2/applications/@me", None)
            .await
            .ok()
            .and_then(|value| {
                value["id"]
                    .as_str()
                    .filter(|id| snowflake(id))
                    .map(str::to_owned)
            })
            .ok_or("无法确认 Discord 应用身份")?;
        Ok(Identity {
            id: user.id,
            username: user.username.chars().take(80).collect(),
            application,
        })
    }

    pub async fn call(
        &self,
        token: &str,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, Error> {
        let mut authorization =
            header::HeaderValue::from_str(&format!("Bot {token}")).map_err(|_| Error {
                status: 401,
                retry_after: None,
                uncertain: false,
            })?;
        authorization.set_sensitive(true);
        let uncertain = |status| Error {
            status,
            retry_after: None,
            uncertain: true,
        };
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.origin))
            .header(header::AUTHORIZATION, authorization)
            .header(
                header::USER_AGENT,
                concat!(
                    "DiscordBot (https://github.com/token-hunter/CrewVela, ",
                    env!("CARGO_PKG_VERSION"),
                    ")"
                ),
            );
        if let Some(body) = body {
            request = request.json(&body);
        }
        let mut response = request.send().await.map_err(|_| uncertain(0))?;
        let status = response.status().as_u16();
        let retry_header = response
            .headers()
            .get(header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(seconds);
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| uncertain(status))? {
            if data.len().saturating_add(chunk.len()) > 1024 * 1024 {
                return Err(uncertain(status));
            }
            data.extend_from_slice(&chunk);
        }
        let data = serde_json::from_slice::<Value>(&data);
        if !(200..300).contains(&status) {
            return Err(Error {
                status,
                retry_after: retry_header.or_else(|| {
                    data.as_ref()
                        .ok()?
                        .get("retry_after")?
                        .as_f64()
                        .and_then(retry_seconds)
                }),
                uncertain: status >= 500,
            });
        }
        data.map_err(|_| uncertain(status))
    }

    pub async fn socket(&self, gateway: &str) -> Result<Socket> {
        let url = websocket_url(gateway).context("Discord Gateway 地址无效")?;
        let key = generate_key();
        let expected = derive_accept_key(key.as_bytes());
        let response = self
            .http
            .get(url)
            .header(header::CONNECTION, "Upgrade")
            .header(header::UPGRADE, "websocket")
            .header(header::SEC_WEBSOCKET_VERSION, "13")
            .header(header::SEC_WEBSOCKET_KEY, key)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("无法连接 Discord Gateway"))?;
        ensure!(
            response.status() == reqwest::StatusCode::SWITCHING_PROTOCOLS
                && response
                    .headers()
                    .get(header::SEC_WEBSOCKET_ACCEPT)
                    .and_then(|v| v.to_str().ok())
                    == Some(expected.as_str())
                && response
                    .headers()
                    .get(header::UPGRADE)
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|value| value.eq_ignore_ascii_case("websocket"))
                && response
                    .headers()
                    .get_all(header::CONNECTION)
                    .iter()
                    .filter_map(|v| v.to_str().ok())
                    .flat_map(|value| value.split(','))
                    .any(|value| value.trim().eq_ignore_ascii_case("upgrade"))
                && !response
                    .headers()
                    .contains_key(header::SEC_WEBSOCKET_EXTENSIONS)
                && !response
                    .headers()
                    .contains_key(header::SEC_WEBSOCKET_PROTOCOL),
            "Discord Gateway 握手失败"
        );
        let stream = response
            .upgrade()
            .await
            .map_err(|_| anyhow::anyhow!("Discord Gateway 握手失败"))?;
        let config = WebSocketConfig::default()
            .max_message_size(Some(4 * 1024 * 1024))
            .max_frame_size(Some(4 * 1024 * 1024));
        Ok(WebSocketStream::from_raw_socket(stream, Role::Client, Some(config)).await)
    }

    pub async fn send_reply(
        &self,
        token: &str,
        channel: &str,
        source: &str,
        nonce: &str,
        text: &str,
    ) -> Result<Value, Error> {
        self.call(token, Method::POST, &format!("/channels/{channel}/messages"), Some(json!({
            "content":text,"allowed_mentions":{"parse":[],"replied_user":false},
            "message_reference":{"message_id":source,"channel_id":channel,"fail_if_not_exists":false},
            "nonce":nonce,"enforce_nonce":true,
        }))).await
    }

    pub async fn edit_reply(
        &self,
        token: &str,
        channel: &str,
        reply: &str,
        text: &str,
    ) -> Result<Value, Error> {
        self.call(
            token,
            Method::PATCH,
            &format!("/channels/{channel}/messages/{reply}"),
            Some(json!({
                "content":text,"allowed_mentions":{"parse":[],"replied_user":false},
            })),
        )
        .await
    }
}

fn seconds(value: &str) -> Option<u64> {
    value.parse::<f64>().ok().and_then(retry_seconds)
}

fn retry_seconds(value: f64) -> Option<u64> {
    (value.is_finite() && value >= 0.0).then(|| value.ceil() as u64)
}

pub(super) fn websocket_url(gateway: &str) -> Option<Url> {
    let mut url = Url::parse(gateway).ok()?;
    let host = url.host_str()?;
    let valid_host = host == "gateway.discord.gg"
        || (host.starts_with("gateway-")
            && host.ends_with(".discord.gg")
            && !host.trim_end_matches(".discord.gg").contains('.'));
    if !valid_host
        || url.scheme() != "wss"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.path() != "/"
    {
        return None;
    }
    url.set_scheme("https").ok()?;
    url.set_query(Some("v=10&encoding=json"));
    url.set_fragment(None);
    Some(url)
}
