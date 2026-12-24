//! Grok Build can send secondary title and dashboard prompts even in print
//! mode. For a custom provider, accept only one authenticated main request
//! from this invocation. No arbitrary URL, header or tool calls are forwarded.
use super::TEXT;
use crate::{routes::Route, workbuddy::client};
use http_body_util::{BodyExt, Full, Limited};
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

type Reply = Response<Full<Bytes>>;
struct Session {
    route: Route,
    prompt: String,
    bearer: String,
    secret: String,
    used: AtomicBool,
    outcome: Mutex<Option<Result<(), String>>>,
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
    pub fn start(route: &Route, prompt: &str, secret: &str) -> Result<Self, String> {
        let err = "无法启动 Grok 本机模型检查";
        let std_listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|_| err)?;
        std_listener.set_nonblocking(true).map_err(|_| err)?;
        let port = std_listener.local_addr().map_err(|_| err)?.port();
        let session = Arc::new(Session {
            route: route.clone(),
            prompt: prompt.to_owned(),
            bearer: format!("Bearer {}", Uuid::new_v4()),
            secret: secret.to_owned(),
            used: AtomicBool::new(false),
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
                            let handler=service_fn(move |req| {
                                let s=session.clone();
                                async move{Ok::<_,Infallible>(serve(s,req).await)}
                            });
                            let fut=http1::Builder::new().keep_alive(false).serve_connection(TokioIo::new(io),handler);
                            let _=tokio::time::timeout(Duration::from_secs(135),fut).await;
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
                || Err("未收到 Grok 的指定模型正文请求，请检查 CLI 版本和协议。".into()),
            )
    }
}
fn refuse(status: StatusCode) -> Reply {
    let mut res = Response::new(Full::new(Bytes::from_static(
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
    if !primary(&body, &s.route.model, &s.prompt) || s.used.swap(true, Ordering::SeqCst) {
        return refuse(StatusCode::BAD_REQUEST);
    }
    let result = complete(&s).await;
    if let Ok(mut outcome) = s.outcome.lock() {
        *outcome = Some(result.as_ref().map(|_| ()).map_err(|msg| msg.clone()))
    }
    result.unwrap_or_else(|_| refuse(StatusCode::BAD_GATEWAY))
}
async fn complete(s: &Session) -> Result<Reply, String> {
    let model = &s.route.model;
    // Grok also adds a local machine summary and workflow reminders. Forward
    // only the validated text pair, with the application's fixed request URL.
    let mut request = client(120)?.post(format!("{}/chat/completions", s.route.base));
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
        .body(Full::new(Bytes::from(data)))
        .map_err(|_| "无法向 Grok 传递答复".into())
}
#[cfg(test)]
mod tests {
    use super::*;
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
