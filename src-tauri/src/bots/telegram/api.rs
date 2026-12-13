use anyhow::Result;
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Deserialize)]
pub(super) struct Identity {
    pub id: i64,
    pub username: String,
    is_bot: bool,
}

#[derive(Deserialize)]
pub(super) struct User {
    pub id: i64,
    #[serde(default)]
    pub is_bot: bool,
    pub first_name: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct Chat {
    pub id: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct ReplyInfo {
    #[serde(rename = "from")]
    pub sender: Option<User>,
}

#[derive(Deserialize)]
pub(super) struct Message {
    pub message_id: i64,
    pub message_thread_id: Option<i64>,
    pub chat: Chat,
    pub date: i64,
    #[serde(rename = "from")]
    pub sender: Option<User>,
    pub sender_chat: Option<serde::de::IgnoredAny>,
    pub text: Option<String>,
    pub reply_to_message: Option<ReplyInfo>,
}

#[derive(Deserialize)]
pub(super) struct Update {
    pub update_id: i64,
    pub message: Option<Message>,
}

#[derive(Deserialize)]
struct Envelope<T> {
    ok: bool,
    result: Option<T>,
    error_code: Option<u16>,
    description: Option<String>,
    parameters: Option<Parameters>,
}

#[derive(Deserialize)]
struct Parameters {
    retry_after: Option<u64>,
}

pub(super) struct Error {
    pub status: u16,
    pub retry_after: Option<u64>,
    pub unchanged: bool,
    // A send without a response may have succeeded server-side.
    pub uncertain: bool,
}

impl Error {
    pub fn health(&self) -> &'static str {
        match self.status {
            401 | 404 => "tokenInvalid",
            409 => "conflict",
            429 => "rateLimited",
            _ => "networkError",
        }
    }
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
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(18)),
        )
        .build()?;
        Ok(Self {
            http,
            origin: "https://api.telegram.org".into(),
        })
    }

    #[cfg(test)]
    pub fn fixture(origin: String) -> Self {
        let http = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        Self { http, origin }
    }

    pub async fn identity(&self, token: &str) -> Result<Identity, String> {
        let token_ok = token.len() <= 200
            && token.split_once(':').is_some_and(|(id, secret)| {
                !id.is_empty()
                    && id.bytes().all(|c| c.is_ascii_digit())
                    && secret.len() >= 20
                    && secret
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
            });
        if !token_ok {
            return Err("Telegram Bot Token 格式无效".into());
        }
        let bot: Identity =
            self.call(token, "getMe", json!({}))
                .await
                .map_err(|error| match error.health() {
                    "tokenInvalid" => "Telegram Bot Token 无效",
                    _ => "无法连接 Telegram Bot API，请检查网络或代理",
                })?;
        if !bot.is_bot
            || bot.id <= 0
            || bot.username.is_empty()
            || bot.username.len() > 64
            || !bot
                .username
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_')
        {
            return Err("无法确认 Telegram 机器人身份".into());
        }
        let webhook: Value = self
            .call(token, "getWebhookInfo", json!({}))
            .await
            .map_err(|_| "无法检查 Telegram 机器人监听设置".to_owned())?;
        match webhook["url"].as_str() {
            Some("") => Ok(bot),
            Some(_) => {
                Err("这个 Telegram 机器人已有 Webhook，请为 CrewVela 使用独立的机器人".into())
            }
            None => Err("无法确认 Telegram 机器人监听设置".into()),
        }
    }

    pub async fn call<T: DeserializeOwned>(
        &self,
        token: &str,
        method: &str,
        body: Value,
    ) -> Result<T, Error> {
        // Never propagate reqwest errors or Telegram descriptions. The URL contains the token.
        let uncertain = |status| Error {
            status,
            retry_after: None,
            unchanged: false,
            uncertain: true,
        };
        let mut result = self
            .http
            .post(format!("{}/bot{token}/{method}", self.origin))
            .json(&body)
            .send()
            .await
            .map_err(|_| uncertain(0))?;
        let status = result.status().as_u16();
        let mut body = Vec::new();
        while let Some(chunk) = result.chunk().await.map_err(|_| uncertain(status))? {
            if body.len().saturating_add(chunk.len()) > 1024 * 1024 {
                return Err(uncertain(status));
            }
            body.extend_from_slice(&chunk);
        }
        let response: Envelope<T> = serde_json::from_slice(&body).map_err(|_| uncertain(status))?;
        if response.ok {
            return response.result.ok_or_else(|| uncertain(status));
        }
        let status = response.error_code.unwrap_or(status);
        Err(Error {
            status,
            retry_after: response.parameters.and_then(|params| params.retry_after),
            unchanged: response
                .description
                .as_deref()
                .is_some_and(|description| description.contains("message is not modified")),
            uncertain: status >= 500,
        })
    }
}
