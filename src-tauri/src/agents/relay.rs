//! One loopback capability per custom CLI invocation. Grok can send
//! unrelated title prompts; DSH and Kimi buffer their visible text until
//! completion. No arbitrary URL, header, tools, or extra turns are forwarded.
use super::TEXT;
use crate::{generation::Decoder, live::Live, routes::Route, workbuddy::generation_client};
use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, Limited, StreamBody};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response, StatusCode,
};
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::task::{JoinHandle, JoinSet};
use uuid::Uuid;

type Reply = Response<UnsyncBoxBody<Bytes, std::io::Error>>;
fn fixed(data: Bytes) -> UnsyncBoxBody<Bytes, std::io::Error> {
    Full::new(data).map_err(|e| match e {}).boxed_unsync()
}
struct Session {
    route: Route,
    prompt: String,
    bearer: String,
    secret: String,
    used: AtomicBool,
    live: Live,
    outcome: Mutex<Option<Result<(), String>>>,
}
impl Session {
    fn record(&self, result: Result<(), String>) {
        if let Ok(mut current) = self.outcome.lock() {
            *current = Some(result);
        }
    }
    fn stream_error(&self, message: String) -> std::io::Error {
        self.record(Err(message));
        std::io::Error::other("无法确认完整的模型答复")
    }
}
pub struct Bridge {
    session: Arc<Session>,
    server: JoinHandle<()>,
    pub base: String,
}
impl Drop for Bridge {
    fn drop(&mut self) {
        self.server.abort()
    }
}
impl Bridge {
    pub fn start(route: &Route, prompt: &str, secret: &str, live: Live) -> Result<Self, String> {
        let err = "无法启动本机模型通道";
        let std_listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| err)?;
        std_listener.set_nonblocking(true).map_err(|_| err)?;
        let port = std_listener.local_addr().map_err(|_| err)?.port();
        let session = Arc::new(Session {
            route: route.clone(),
            prompt: prompt.to_owned(),
            bearer: format!("Bearer {}", Uuid::new_v4()),
            secret: secret.to_owned(),
            used: AtomicBool::new(false),
            live,
            outcome: Mutex::new(None),
        });
        let pending = session.clone();
        let server=tokio::runtime::Handle::try_current().map_err(|_|err)?.spawn(async move {
            let Ok(listener)=tokio::net::TcpListener::from_std(std_listener) else{return};
            let mut connections=JoinSet::new();
            loop {
                tokio::select!{
                    _=connections.join_next(),if !connections.is_empty()=>{},
                    next=listener.accept()=>{
                        let Ok((io,_))=next else{break};
                        if connections.len()>=12 {continue}
                        let session=pending.clone();
                        connections.spawn(async move{
                            let headers=Arc::new(AtomicBool::new(false));
                            let ready=headers.clone();
                            let handler=service_fn(move |req| {
                                ready.store(true,Ordering::Release);
                                let s=session.clone();
                                async move{Ok::<_,Infallible>(serve(s,req).await)}
                            });
                            let fut=http1::Builder::new().keep_alive(false).serve_connection(TokioIo::new(io),handler);
                            // Bound incomplete local request headers, never the inference.
                            tokio::pin!(fut);
                            tokio::select! {
                                _ = &mut fut => {},
                                _ = tokio::time::sleep(Duration::from_secs(10)) => {
                                    if headers.load(Ordering::Acquire) { let _ = fut.await; }
                                }
                            }
                        });
                    }
                }
            }
        });
        Ok(Self {
            base: format!("http://127.0.0.1:{port}/v1"),
            session,
            server,
        })
    }
    pub fn key(&self) -> &str {
        &self.session.bearer[7..]
    }
    pub fn finish(&self) -> Result<(), String> {
        self.session
            .outcome
            .lock()
            .ok()
            .and_then(|r| r.clone())
            .unwrap_or_else(
                || Err("未收到客户端的指定模型正文请求，请检查 CLI 版本和协议。".into()),
            )
    }
}
fn refuse(status: StatusCode) -> Reply {
    let mut res = Response::new(fixed(Bytes::from_static(
        br#"{"error":{"message":"Only the selected text turn is enabled"}}"#,
    )));
    *res.status_mut() = status;
    res
}
fn primary(request: &Value, model: &str, prompt: &str) -> bool {
    let Some(messages) = request["messages"].as_array() else {
        return false;
    };
    let (Some(sys), Some(user)) = (messages.first(), messages.last()) else {
        return false;
    };
    request["model"] == model
        && request["stream"] == true
        && sys["role"] == "system"
        && sys["content"] == TEXT
        && user["role"] == "user"
        && user["content"] == prompt
        && (request["tools"].is_null() || request["tools"].as_array().is_some_and(|v| v.is_empty()))
}
async fn serve(s: Arc<Session>, req: Request<Incoming>) -> Reply {
    if req.method() != hyper::Method::POST
        || req.uri().path_and_query().map(|p| p.as_str()) != Some("/v1/chat/completions")
        || req
            .headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            != Some(&s.bearer)
    {
        return refuse(StatusCode::FORBIDDEN);
    }
    let Ok(Ok(raw)) = tokio::time::timeout(
        Duration::from_secs(5),
        Limited::new(req.into_body(), 4 * 1024 * 1024).collect(),
    )
    .await
    else {
        return refuse(StatusCode::BAD_REQUEST);
    };
    let Ok(body) = serde_json::from_slice::<Value>(&raw.to_bytes()) else {
        return refuse(StatusCode::BAD_REQUEST);
    };
    let grok = s.route.engine == "grok";
    let allowed = if grok {
        primary(&body, &s.route.model, &s.prompt)
    } else {
        matches_text(&body, &s.route.model, &s.prompt)
    };
    if !allowed || s.used.swap(true, Ordering::SeqCst) {
        return refuse(StatusCode::BAD_REQUEST);
    }
    let result = if grok {
        complete(&s).await
    } else {
        stream_turn(s.clone(), body).await
    };
    // For a streamed reply, HTTP headers alone do not establish success.
    if grok || result.is_err() {
        s.record(result.as_ref().map(|_| ()).map_err(|msg| msg.clone()));
    }
    result.unwrap_or_else(|_| refuse(StatusCode::BAD_GATEWAY))
}
fn matches_text(body: &Value, model: &str, prompt: &str) -> bool {
    let Some(messages) = body["messages"].as_array() else {
        return false;
    };
    if body["model"] != model || body["stream"] != true {
        return false;
    }
    let Some(first) = messages.iter().find(|m| m["role"] == "user") else {
        return false;
    };
    first["content"] == prompt
        || first["content"].as_array().is_some_and(|parts| {
            parts.len() == 1 && parts[0]["type"] == "text" && parts[0]["text"] == prompt
        })
}

// Preserve the selected client's system instructions and sampling settings.
// As with Grok, the relay permits only this one text-only inference. Never
// allow a second tool turn or provider-selected destination. The CLI remains
// the source of the final answer, independently of the optional preview.
async fn stream_turn(s: Arc<Session>, mut body: Value) -> Result<Reply, String> {
    let fields = body.as_object_mut().ok_or("客户端请求格式错误")?;
    for k in [
        "tools",
        "tool_choice",
        "parallel_tool_calls",
        "functions",
        "function_call",
    ] {
        fields.remove(k);
    }
    let key = if s.secret.is_empty() {
        "local-magpie"
    } else {
        &s.secret
    };
    let upstream = generation_client()?
        .post(format!("{}/chat/completions", s.route.base))
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|_| "无法连接指定供应商")?;
    if !upstream.status().is_success() {
        return Err(format!("供应商 HTTP {}", upstream.status()));
    }
    let mime = upstream
        .headers()
        .get("content-type")
        .and_then(|m| m.to_str().ok())
        .unwrap_or("text/event-stream")
        .to_owned();
    let stream = futures_util::stream::try_unfold(
        (upstream, Decoder::default(), 0usize),
        move |(mut upstream, mut decoder, total)| {
            let session = s.clone();
            async move {
                let Some(bytes) = upstream
                    .chunk()
                    .await
                    .map_err(|_| session.stream_error("供应商响应中断".into()))?
                else {
                    decoder
                        .finish(&session.route, &session.live)
                        .map_err(|err| session.stream_error(err))?;
                    session.record(Ok(()));
                    return Ok::<_, std::io::Error>(None);
                };
                let total = total + bytes.len();
                if total > 32 * 1024 * 1024 {
                    return Err(session.stream_error("供应商响应过大".into()));
                }
                session.live.activity();
                decoder
                    .push(&bytes, &session.route, &session.live)
                    .map_err(|err| session.stream_error(err))?;
                if decoder.completed() {
                    session.record(Ok(()));
                }
                Ok(Some((
                    hyper::body::Frame::data(bytes),
                    (upstream, decoder, total),
                )))
            }
        },
    );
    Response::builder()
        .header("content-type", mime)
        .body(StreamBody::new(stream).boxed_unsync())
        .map_err(|_| "无法传递客户端答复".into())
}
async fn complete(s: &Session) -> Result<Reply, String> {
    let model = &s.route.model;
    // Grok also adds a local machine summary and workflow reminders. Forward
    // only the validated text pair, with the application's fixed request URL.
    let mut request = generation_client()?.post(format!("{}/chat/completions", s.route.base));
    if !s.secret.is_empty() {
        request = request.bearer_auth(&s.secret)
    }
    let mut upstream = request
        .json(&json!({
            "model":model,"stream":false,"messages":[
                {"role":"system","content":TEXT},{"role":"user","content":s.prompt}
            ]
        }))
        .send()
        .await
        .map_err(|_| "无法连接 Grok 的指定供应商")?;
    if !upstream.status().is_success() {
        return Err(format!("供应商 HTTP {}", upstream.status()));
    }
    let mut raw = Vec::new();
    while let Some(chunk) = upstream.chunk().await.map_err(|_| "供应商返回不完整")? {
        if raw.len() + chunk.len() > 4 * 1024 * 1024 {
            return Err("供应商返回过长".into());
        }
        raw.extend_from_slice(&chunk)
    }
    let v: Value = serde_json::from_slice(&raw).map_err(|_| "供应商响应格式错误")?;
    if v["model"] != model.as_str()
        && !(s.route.magpie()
            && model
                .split_once('/')
                .is_some_and(|(_, id)| v["model"] == id))
    {
        return Err("Grok 供应商返回的模型与指定模型不一致".into());
    }
    s.live.measure(|m| m.provider(&v));
    let choice = &v["choices"][0];
    let answer = choice["message"]["content"]
        .as_str()
        .filter(|x| !x.trim().is_empty() && choice["finish_reason"] == "stop")
        .ok_or("Grok 供应商未返回完整的文本")?;
    let id = format!("chatcmpl-{}", Uuid::new_v4());
    let frame = |delta: Value, finish: Value| {
        json!({
            "id":id,"object":"chat.completion.chunk","model":model,"created":chrono::Utc::now().timestamp(),
            "choices":[{"index":0,"delta":delta,"finish_reason":finish}]
        })
    };
    let data = format!(
        "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
        frame(json!({"role":"assistant","content":answer}), Value::Null),
        frame(json!({}), json!("stop"))
    );
    Response::builder()
        .header("content-type", "text/event-stream")
        .body(fixed(Bytes::from(data)))
        .map_err(|_| "无法向 Grok 传递答复".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_matching_dsh_or_kimi_text_can_start_the_request() {
        let mut request = json!({"model":"o/m","stream":true,"messages":[{"role":"system","content":"setup"},{"role":"user","content":[{"type":"text","text":"body"}]}]});
        assert!(matches_text(&request, "o/m", "body"));
        assert!(!matches_text(&request, "o/x", "body"));
        assert!(!matches_text(&request, "o/m", "other"));
        request["messages"][1]["content"] = json!("body");
        assert!(matches_text(&request, "o/m", "body"));
        request["stream"] = json!(false);
        assert!(!matches_text(&request, "o/m", "body"));
    }
    #[test]
    fn selected_turn_only() {
        let mut v = json!({"model":"vendor/test","stream":true,"messages":[{"role":"system","content":TEXT},{"role":"user","content":"one"}]});
        assert!(primary(&v, "vendor/test", "one"));
        assert!(!primary(&v, "other/test", "one"));
        assert!(!primary(&v, "vendor/test", "two"));
        v["messages"][0]["content"] = json!("Write a dashboard title");
        assert!(!primary(&v, "vendor/test", "one"));
        v["messages"][0]["content"] = json!(TEXT);
        v["tools"] = json!([{"type":"function"}]);
        assert!(!primary(&v, "vendor/test", "one"));
    }
}
