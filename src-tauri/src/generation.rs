//! Chat Completions, with one POST per invocation. JSON-only gateways may
//! ignore stream=true. Never infer success from the partial preview.
use crate::{
    live::{self, Live},
    routes::Route,
    workbuddy::{generation_client, Message},
};
use serde_json::{json, Value};

const INVALID: &str = "供应商返回了无法识别的回复";
const WRONG: &str = "供应商响应模型不匹配";
const LIMIT: &str = "供应商回复过长，请缩小任务范围";

pub async fn generate(
    route: &Route,
    messages: &[Message],
    key: &str,
    live: &Live,
    pictures: &crate::pictures::Pictures,
) -> Result<String, String> {
    let mut req = generation_client()?.post(format!("{}/chat/completions", route.base));
    if !key.is_empty() {
        req = req.bearer_auth(key);
    } else if route.magpie() {
        req = crate::workbuddy::magpie_auth(req);
    }
    let stream = live::stream_enabled();
    let messages = pictures.chat(messages)?;
    live.connected(false);
    live.measure(|m| m.sent = true);
    let mut response = req
        .json(&json!({"model":route.model,"messages":messages,"stream":stream}))
        .send()
        .await
        .map_err(|_| "无法连接供应商，请检查基址和网络")?;
    if !response.status().is_success() {
        if !pictures.is_empty() {
            return Err(format!("供应商 HTTP {}，图片请求未成功。请核对模型是否支持图片和大小限制，未转为纯文字重发", response.status()));
        }
        let hint = if stream && matches!(response.status().as_u16(), 400 | 406 | 415 | 422) {
            "。若接口不支持流式响应，可在「心跳与输出」中关闭直连流式输出后手动重试"
        } else {
            ""
        };
        return Err(format!("供应商 HTTP {}{hint}", response.status()));
    }
    live.note("已收到供应商响应头");
    live.activity();
    let mut decoder = Decoder::default();
    let mut total = 0;
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|_| "供应商连接中断，未采用未完成的回复")?
    {
        total += bytes.len();
        if total > 32 * 1024 * 1024 {
            return Err(LIMIT.into());
        }
        live.activity();
        decoder.push(&bytes, route, live)?;
        if decoder.done {
            break;
        }
    }
    decoder.finish(route, live)
}

#[derive(Default)]
pub(crate) struct Decoder {
    line: Vec<u8>,
    event: String,
    json: bool,
    verified: bool,
    body: String,
    stopped: bool,
    done: bool,
}
impl Decoder {
    pub(crate) fn push(&mut self, bytes: &[u8], route: &Route, live: &Live) -> Result<(), String> {
        // Split only at ASCII delimiters. A multibyte character can cross reads.
        for segment in bytes.split_inclusive(|b| *b == b'\n') {
            self.line.extend_from_slice(segment);
            if self.line.len() > 4 * 1024 * 1024 {
                return Err(LIMIT.into());
            }
            if !self.json && segment.last() == Some(&b'\n') {
                self.line(route, live)?;
            }
            if self.done {
                break;
            }
        }
        Ok(())
    }
    fn line(&mut self, route: &Route, live: &Live) -> Result<(), String> {
        let line = std::str::from_utf8(&self.line)
            .map_err(|_| INVALID)?
            .trim_start_matches('\u{feff}')
            .trim_end_matches(['\r', '\n']);
        if line.trim_start().starts_with('{') {
            self.json = true;
            return Ok(());
        }
        if line.is_empty() {
            self.dispatch(route, live)?;
        } else if let Some(data) = line.strip_prefix("data:") {
            if !self.event.is_empty() {
                self.event.push('\n');
            }
            self.event.push_str(data.strip_prefix(' ').unwrap_or(data));
            if self.event.len() > 4 * 1024 * 1024 {
                return Err(LIMIT.into());
            }
        }
        self.line.clear();
        Ok(())
    }
    fn dispatch(&mut self, route: &Route, live: &Live) -> Result<(), String> {
        let data = std::mem::take(&mut self.event);
        match data.trim() {
            "" => return Ok(()),
            "[DONE]" => {
                self.done = true;
                return Ok(());
            }
            _ => (),
        }
        let value: Value = serde_json::from_str(&data).map_err(|_| INVALID)?;
        self.accept(&value, route, live)
    }
    fn accept(&mut self, value: &Value, route: &Route, live: &Live) -> Result<(), String> {
        if !value["error"].is_null() {
            return Err("供应商报告生成失败，已丢弃不完整的答复".into());
        }
        if !value["model"].is_null() {
            if value["model"] != route.model
                && !(route.magpie()
                    && route
                        .model
                        .split_once('/')
                        .is_some_and(|(_, id)| value["model"] == id))
            {
                return Err(WRONG.into());
            }
            if !self.verified && !self.body.is_empty() {
                live.delta(&self.body);
            }
            self.verified = true;
        }
        live.measure(|meter| meter.provider(value));
        let choice = &value["choices"][0];
        if choice.is_null() {
            return Ok(());
        }
        if choice["index"].as_u64().is_some_and(|i| i != 0) {
            return Err(INVALID.into());
        }
        match choice["finish_reason"].as_str() {
            Some("length") => return Err("回复被截断".into()),
            Some("stop") => self.stopped = true,
            None | Some("") => (),
            Some(_) => return Err("模型未正常完成文本答复".into()),
        }
        let delta = &choice["delta"];
        if let Some(summary) = delta["reasoning_summary"].as_str() {
            if self.verified {
                live.summary(summary);
            }
        }
        let text = if self.json {
            choice["message"]["content"]
                .as_str()
                .ok_or("直连未返回文本")?
        } else {
            delta["content"].as_str().unwrap_or_default()
        };
        if !text.is_empty() {
            // The stream and individual frames already have transport bounds.
            // A complete answer must not be rejected by the preview length.
            self.body.push_str(text);
            // Do not publish bytes until the provider confirms the model.
            if self.verified {
                live.delta(text);
            }
        }
        Ok(())
    }
    // A streaming CLI can stop reading at the terminal event, before HTTP EOF.
    pub(crate) fn completed(&self) -> bool {
        self.verified && (self.stopped || self.done) && !self.body.trim().is_empty()
    }
    pub(crate) fn finish(mut self, route: &Route, live: &Live) -> Result<String, String> {
        if !self.json && !self.line.is_empty() {
            self.line(route, live)?;
        }
        if self.json {
            let json = std::str::from_utf8(&self.line)
                .map_err(|_| INVALID)?
                .trim_start_matches('\u{feff}');
            let data: Value = serde_json::from_str(json).map_err(|_| INVALID)?;
            self.accept(&data, route, live)?;
        } else {
            self.dispatch(route, live)?;
            if !(self.stopped || self.done) {
                return Err("流式回复中途结束，未采用不完整的内容".into());
            }
        }
        if !self.verified {
            return Err(WRONG.into());
        }
        if self.body.trim().is_empty() {
            return Err("直连未返回文本".into());
        }
        Ok(self.body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::Board;

    fn target() -> Route {
        Route {
            id: "demo".into(),
            engine: "direct".into(),
            model: "lab/a".into(),
            auth: "none".into(),
            base: "http://127.0.0.1:2222/v1".into(),
            via_magpie: true,
            reasoning: None,
        }
    }
    #[test]
    fn usage_only_tail_before_interruption_survives_and_slots_do_not_share_meters() {
        let board = Board::default();
        let route = target();
        let mut parser = Decoder::default();
        let meter = std::sync::Arc::default();
        let live = board.slot(1).measured(std::sync::Arc::clone(&meter));
        let tail = b"data: {\"model\":\"a\",\"choices\":[],\"usage\":{\"total_tokens\":42}}\n\n";
        for _ in 0..2 {
            parser.push(tail, &route, &live).unwrap();
        }
        assert!(parser.finish(&route, &live).is_err());
        assert_eq!(meter.lock().unwrap().reading().0.unwrap().total,Some(42));
        let other = board.slot(1).measured(Default::default());
        other.measure(|m| assert!(m.reading().0.is_none()));
    }

    fn decode(text: &str) -> Result<String, String> {
        let mut parser = Decoder::default();
        let live = Live::default();
        let route = target();
        for part in text.as_bytes().chunks(3) {
            parser.push(part, &route, &live)?;
        }
        parser.finish(&route, &live)
    }
    #[test]
    fn complete_large_direct_reply_outlives_the_live_preview() {
        let text = format!("开头{}\n末尾", "内容".repeat(90_000));
        let data = serde_json::json!({"model":"lab/a","choices":[{"message":{"content":text},"finish_reason":"stop"}]}).to_string();
        let mut parser = Decoder::default();
        let live = Live::default();
        let route = target();
        parser.push(data.as_bytes(), &route, &live).unwrap();
        assert_eq!(parser.finish(&route, &live).unwrap(),text);
    }

    #[test]
    fn split_utf8_multiline_crlf_and_approved_summary_only() {
        let board = Board::default();
        let live = board.slot(1);
        live.begin(1);
        let route = target();
        let wire=concat!(
            ": ping\r\n\r\n",
            "event: message\r\ndata: {\"model\":\"a\",\r\ndata: \"choices\":[{\"delta\":{\"content\":\"普通\",\"reasoning_content\":\"PRIVATE\",\"reasoning_summary\":\"公开\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"文本🌱\",\"tool_calls\":[{\"name\":\"PRIVATE\"}]}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
            "data: [DONE]\n\n");
        let mut d = Decoder::default();
        for byte in wire.as_bytes().chunks(1) {
            d.push(byte, &route, &live).unwrap();
        }
        let frame = serde_json::to_value(board.frames(&[])).unwrap();
        assert!(!frame.to_string().contains("PRIVATE"));
        assert_eq!(frame[0]["text"], "普通文本🌱");
        assert_eq!(frame[0]["summary"], "公开");
        assert!(d.completed());
        assert_eq!(d.finish(&route, &live).unwrap(), "普通文本🌱");
    }

    #[test]
    fn late_provider_confirmation_releases_complete_preview_only_for_matching_model() {
        let board = Board::default();
        let live = board.slot(0);
        live.begin(0);
        let route = target();
        let mut parser = Decoder::default();
        parser
            .push(
                b"data: {\"choices\":[{\"delta\":{\"content\":\"one\"}}]}\n\n",
                &route,
                &live,
            )
            .unwrap();
        let text = || serde_json::to_value(board.frames(&[])).unwrap()[0]["text"].clone();
        assert_eq!(text(), "");
        parser
            .push(
                b"data: {\"model\":\"lab/a\",\"choices\":[{\"delta\":{\"content\":\"two\"}}]}\n\n",
                &route,
                &live,
            )
            .unwrap();
        assert_eq!(text(), "onetwo");
        assert!(!parser.completed());
        parser.push(b"data: [DONE]\n\n", &route, &live).unwrap();
        assert!(parser.completed());
        assert_eq!(parser.finish(&route, &live).unwrap(), "onetwo");
    }
    #[test]
    fn accepts_nonstream_json_ignores_raw_metadata_and_rejects_wrong_models() {
        let body = json!({"model":"lab/a","choices":[{"message":{"content":"answer","reasoning_content":"skip"}}]});
        for data in [
            body.to_string(),
            serde_json::to_string_pretty(&body).unwrap(),
        ] {
            assert_eq!(decode(&data).unwrap(), "answer");
        }
        let msg =
            "data: {\"model\":\"lab/a\",\"choices\":[{\"delta\":{\"content\":\"piece\"}}]}\n\n";
        assert!(decode(msg).is_err());
        assert!(
            decode(&(msg.to_owned() + "data: {\"model\":\"lab/b\"}\n\ndata: [DONE]\n\n")).is_err()
        );
        assert!(
            decode(&(msg.to_owned() + "data: {\"error\":{\"message\":\"private\"}}\n\n")).is_err()
        );
        assert!(decode(
            &(msg.to_owned() + "data: {\"choices\":[{\"finish_reason\":\"length\"}]}\n\n")
        )
        .is_err());
        assert!(decode(
            "data: {\"choices\":[{\"delta\":{\"content\":\"bad\"}}]}\n\ndata: [DONE]\n\n"
        )
        .is_err());
        assert_eq!(decode(&(msg.to_owned() + "data: [DONE]")).unwrap(), "piece");
    }
}
