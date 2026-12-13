use super::{api, configured_bot, now, route, Bot, BotStore, Incoming};
use anyhow::{ensure, Context, Result};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::time::{interval, sleep, sleep_until, timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::Message;

const MESSAGE_INTENTS: u32 = (1 << 9) | (1 << 12);

#[derive(Deserialize)]
struct Event {
    op: u8,
    s: Option<u64>,
    t: Option<String>,
    #[serde(default)]
    d: Value,
}

#[derive(Default)]
struct Resume {
    id: Option<String>,
    url: Option<String>,
    sequence: Option<u64>,
}

impl Resume {
    fn identify(&self, token: &str) -> Value {
        if let (Some(id), Some(sequence)) = (&self.id, self.sequence) {
            json!({"op":6,"d":{"token":token,"session_id":id,"seq":sequence}})
        } else {
            json!({"op":2,"d":{"token":token,"intents":MESSAGE_INTENTS,
                "properties":{"os":std::env::consts::OS,"browser":"CrewVela","device":"CrewVela"}}})
        }
    }
}

enum Disconnect {
    Resume,
    Reset,
    Unavailable,
}

pub(super) async fn listen(store: BotStore) {
    let mut current_revision = String::new();
    let mut resume = Resume::default();
    let mut backoff = 2;
    loop {
        let Ok(Some(bot)) = configured_bot(&store) else {
            resume = Resume::default();
            sleep(Duration::from_secs(4)).await;
            continue;
        };
        if current_revision != bot.revision {
            resume = Resume::default();
            current_revision.clone_from(&bot.revision);
            backoff = 2;
        }
        let Some(token) = crate::secrets::get(&bot.credential()).ok().flatten() else {
            bot.health("tokenInvalid");
            sleep(Duration::from_secs(12)).await;
            continue;
        };
        bot.health("connecting");
        let outcome = match api::Client::new() {
            Ok(client) => session(&store, &bot, &client, &token, &mut resume).await,
            Err(error) => Err(error),
        };
        let delay = match outcome {
            Ok(Disconnect::Unavailable) => {
                bot.health("tokenInvalid");
                resume = Resume::default();
                20
            }
            Ok(action) => {
                if matches!(action, Disconnect::Reset) {
                    resume = Resume::default();
                }
                bot.health("connecting");
                backoff = 2;
                2
            }
            Err(_) => {
                bot.health("networkError");
                let delay = backoff;
                backoff = (backoff * 2).min(30);
                delay
            }
        };
        sleep(Duration::from_secs(delay)).await;
    }
}

async fn send(socket: &mut api::Socket, event: Value) -> Result<()> {
    timeout(
        Duration::from_secs(5),
        socket.send(Message::Text(event.to_string().into())),
    )
    .await
    .context("Discord Gateway 发送超时")?
    .map_err(|_| anyhow::anyhow!("Discord Gateway 发送失败"))
}

async fn session(
    store: &BotStore,
    bot: &Bot,
    client: &api::Client,
    token: &str,
    resume: &mut Resume,
) -> Result<Disconnect> {
    let mut socket = client
        .socket(resume.url.as_deref().unwrap_or(api::GATEWAY))
        .await?;
    let hello = timeout(Duration::from_secs(8), socket.next())
        .await?
        .context("Discord Gateway 未完成握手")?
        .map_err(|_| anyhow::anyhow!("Discord Gateway 未完成握手"))?;
    let Message::Text(hello) = hello else {
        anyhow::bail!("Discord Gateway 未完成握手")
    };
    let hello: Event = serde_json::from_str(&hello)?;
    ensure!(hello.op == 10, "Discord Gateway 未返回心跳配置");
    let heartbeat_ms = hello.d["heartbeat_interval"]
        .as_u64()
        .filter(|ms| (1000..=120_000).contains(ms))
        .context("Discord Gateway 心跳配置无效")?;
    let jitter = (uuid::Uuid::new_v4().as_u128() % u128::from(heartbeat_ms)) as u64;
    let heartbeat_every = Duration::from_millis(heartbeat_ms);
    let mut heartbeat_at = Instant::now() + Duration::from_millis(jitter);
    let mut heartbeat_pending = false;
    let mut change = interval(Duration::from_secs(2));
    change.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let login_deadline = Instant::now() + Duration::from_secs(25);
    let mut ready = false;
    let recovering = resume.id.is_some() && resume.sequence.is_some();
    send(&mut socket, resume.identify(token)).await?;
    loop {
        tokio::select! {
            _ = change.tick() => {
                if !configured_bot(store)?.is_some_and(|current| current.revision == bot.revision) {
                    return Ok(Disconnect::Reset);
                }
                ensure!(ready || Instant::now() < login_deadline, "Discord Gateway 登录超时");
            },
            _ = sleep_until(heartbeat_at) => {
                if heartbeat_pending { anyhow::bail!("Discord Gateway 心跳超时") }
                send(&mut socket, json!({"op":1,"d":resume.sequence})).await?;
                heartbeat_pending = true;
                heartbeat_at = Instant::now() + heartbeat_every;
            },
            packet = socket.next() => {
                match packet.context("Discord Gateway 已断开")?.map_err(|_| anyhow::anyhow!("Discord Gateway 已断开"))? {
                    Message::Text(text) => {
                        let event: Event = serde_json::from_str(&text)?;
                        match event.op {
                            0 => {
                                match event.t.as_deref() {
                                    Some("READY") => {
                                        ensure!(event.d["user"]["id"].as_str() == Some(bot.id.as_str()), "Discord Gateway 机器人身份不匹配");
                                        resume.id = event.d["session_id"].as_str().map(str::to_owned);
                                        resume.url = event.d["resume_gateway_url"].as_str()
                                            .filter(|url| api::websocket_url(url).is_some()).map(str::to_owned);
                                        ready = true;
                                        bot.health("online");
                                    }
                                    Some("RESUMED") => {
                                        ready = true;
                                        bot.health("online");
                                    }
                                    Some("MESSAGE_CREATE") if ready || recovering => {
                                        if let Ok(message) = serde_json::from_value::<Incoming>(event.d) {
                                            // Advance the resumable cursor only after routing commits.
                                            let path = store.path.clone();
                                            let bot = bot.clone();
                                            tauri::async_runtime::spawn_blocking(move || route(&BotStore::new(path), &bot, message, now())).await??;
                                        }
                                    }
                                    _ => {}
                                }
                                if event.s.is_some() { resume.sequence = event.s; }
                            }
                            1 => {
                                send(&mut socket, json!({"op":1,"d":resume.sequence})).await?;
                                heartbeat_pending = true;
                            }
                            7 => return Ok(Disconnect::Resume),
                            9 => return Ok(if event.d == true { Disconnect::Resume } else { Disconnect::Reset }),
                            11 => heartbeat_pending = false,
                            _ => {}
                        }
                    }
                    Message::Close(frame) => {
                        let code = frame.map(|frame| u16::from(frame.code));
                        return Ok(match code {
                            Some(4004 | 4010..=4014) => Disconnect::Unavailable,
                            Some(4007 | 4009 | 1000 | 1001) => Disconnect::Reset,
                            _ => Disconnect::Resume,
                        });
                    }
                    Message::Ping(_) => {
                        timeout(Duration::from_secs(5), socket.flush()).await?
                            .map_err(|_| anyhow::anyhow!("Discord Gateway 发送失败"))?;
                    }
                    _ => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_resumes_with_last_handled_event_and_identifies_without_privileged_access() {
        let start = Resume::default().identify("test");
        assert_eq!(start["op"], 2);
        assert_eq!(start["d"]["intents"], (1 << 9) | (1 << 12));
        let resume = Resume {
            id: Some("session".into()),
            url: Some(api::GATEWAY.into()),
            sequence: Some(7),
        };
        assert_eq!(
            resume.identify("test"),
            json!({"op":6,"d":{"token":"test","session_id":"session","seq":7}})
        );
        assert!(api::websocket_url("wss://gateway-us-east1-a.discord.gg/").is_some());
        assert!(api::websocket_url("wss://gateway.discord.gg.evil.test/").is_none());
        assert!(api::websocket_url("wss://user@gateway.discord.gg/").is_none());
        assert!(api::websocket_url("wss://gateway.discord.gg/extra").is_none());
    }

    #[tokio::test]
    #[ignore = "opens the official Discord Gateway without authenticating"]
    async fn public_gateway_reaches_anonymous_hello() {
        let client = api::Client::new().unwrap();
        let mut socket = client.socket(api::GATEWAY).await.unwrap();
        let first = timeout(Duration::from_secs(5), socket.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let Message::Text(text) = first else {
            panic!("Expected the Gateway Hello frame")
        };
        assert_eq!(serde_json::from_str::<Event>(&text).unwrap().op, 10);
        let _ = socket.close(None).await;
    }
}
