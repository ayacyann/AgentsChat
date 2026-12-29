use serde_json::Value;
pub fn needs_login(text: &str) -> bool {
    let s = text.to_ascii_lowercase();
    [
        "sign in to",
        "please sign in",
        "not logged in",
        "not signed in",
        "not authenticated",
        "credentials_not_configured",
        "authentication required",
        "please log in",
        "run /login",
        "please login",
        "requires authentication",
        "you must login",
        "requires a login",
        "please set an auth",
        "login required",
        "invalid auth method selected",
        "no license or token provided",
        "sign_in_required",
        "auth_required",
        "set an authentication method",
        "没有本地 trae 登录",
        "未登录",
        "请先登录",
    ]
    .iter()
    .any(|m| s.contains(m))
}
pub fn failure(text: &str, native: bool) -> String {
    let s = text.to_ascii_lowercase();
    if [
        "max_tokens",
        "model_context_window_exceeded",
        "stop_reason\":\"length",
        "stopreason\":\"length",
        "\"reason\":\"length",
    ]
    .iter()
    .any(|marker| s.contains(marker))
    {
        return "客户端未返回完整的最终答复，已阻断本轮协作。".into();
    }
    if needs_login(&s) {
        return "客户端要求登录。请完成该 CLI 的登录后重新检测。".into();
    }
    if s.contains("401")
        || s.contains("403")
        || s.contains("invalid api key")
        || s.contains("authentication failed")
    {
        return if native {
            "客户端账号没有权限，请重新登录或核对模型权限。"
        } else {
            "供应商认证失败，请核对密钥、协议及模型权限。"
        }
        .into();
    }
    if s.contains("429") || s.contains("rate limit") || s.contains("quota") {
        return "额度不足或当前限流，未自动更换模型。".into();
    }
    if s.contains("model")
        && [
            "not found",
            "invalid model",
            "unknown model",
            "unsupported model",
            "not recognized",
            "not available",
            "not supported",
            "not configured",
            "model config is missing",
            "invalid model selection",
        ]
        .iter()
        .any(|m| s.contains(m))
    {
        return "客户端不支持该模型或尚未配置，请重新选择。".into();
    }
    if s.contains("invalid argument")
        || s.contains("unexpected argument")
        || s.contains("unknown option")
        || s.contains("unknown flag")
    {
        return "客户端参数不兼容，请核对 CLI 版本。".into();
    }
    if s.contains("404") || s.contains("not implemented") || s.contains("unsupported endpoint") {
        return "网关不支持此接口，请确认协议和服务地址。".into();
    }
    if s.contains("timeout")
        || s.contains("connection refused")
        || s.contains("econnrefused")
        || s.contains("connect error")
    {
        return "客户端连接失败，请检查网络或本机网关。".into();
    }
    if native {
        "本机客户端执行失败。请检查 CLI 登录、当前模型和版本。"
    } else {
        "调用失败。请检查协议、供应商地址、模型 ID 和客户端版本。 "
    }
    .into()
}
pub(super) fn records(raw: &str) -> Vec<Value> {
    if let Ok(value) = serde_json::from_str::<Value>(raw) {
        match value {
            Value::Array(list) => list,
            v => vec![v],
        }
    } else {
        raw.lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect()
    }
}
pub(super) fn valid_result(value: &Value) -> bool {
    value["is_error"] != true
        && value["subtype"].as_str().is_none_or(|s| s == "success")
        && !matches!(
            value["stop_reason"].as_str(),
            Some("max_tokens" | "model_context_window_exceeded" | "refusal" | "length")
        )
}

// Trust structured client status only. The user's files and the returned
// prose can legitimately discuss truncation and must never trigger this.
fn truncated(record: &Value) -> bool {
    ["truncated", "input_truncated", "output_truncated", "context_truncated", "inputTruncated", "outputTruncated"]
        .iter().any(|key| record[*key] == true)
        || ["finish_reason", "stop_reason", "finishReason", "stopReason"]
            .iter().filter_map(|key| record[*key].as_str())
            .any(|value| matches!(value.to_ascii_lowercase().as_str(),
                "length" | "max_tokens" | "model_context_window_exceeded" | "context_length_exceeded" | "truncated"))
}

pub fn parse(engine: &str, out: &str, native: bool) -> Result<String, String> {
    let invalid = || "客户端未返回完整的最终答复，已停止本轮协作。".to_owned();
    let text = match engine {
        "claude" | "qwen" | "workbuddy" | "qoder" | "cursor" => {
            let list = records(out);
            let last = list
                .iter()
                .rev()
                .find(|v| v["type"] == "result" || v["result"].is_string())
                .ok_or_else(invalid)?;
            if !valid_result(last) {
                return Err(failure(&last.to_string(), native));
            }
            last["result"].as_str().ok_or_else(invalid)?.to_string()
        }
        "dsh" => {
            let list = records(out);
            let last = list
                .iter()
                .rev()
                .find(|v| v["type"] == "final")
                .ok_or_else(invalid)?;
            if last["reason"]["kind"] != "completed" {
                return Err(failure(out, native));
            }
            last["text"].as_str().ok_or_else(invalid)?.to_owned()
        }
        "gemini" if out.lines().count() > 1 && serde_json::from_str::<Value>(out).is_err() => {
            let list = records(out);
            if !list
                .last()
                .is_some_and(|r| r["type"] == "result" && r["status"] == "success")
                || list
                    .iter()
                    .any(|r| r["type"] == "error" && r["severity"] != "warning")
            {
                return Err(failure(out, native));
            }
            list.iter()
                .filter(|v| v["type"] == "message" && v["role"] == "assistant")
                .filter_map(|v| v["content"].as_str())
                .collect::<String>()
        }
        "pi" => {
            let list = records(out);
            let message = &list
                .iter()
                .rev()
                .find(|v| v["type"] == "message_end" && v["message"]["role"] == "assistant")
                .ok_or_else(invalid)?["message"];
            if message["stopReason"] != "stop" || list.iter().any(|e| e["aborted"] == true) {
                return Err(failure(out, native));
            }
            message["content"]
                .as_array()
                .ok_or_else(invalid)?
                .iter()
                .filter(|b| b["type"] == "text")
                .filter_map(|b| b["text"].as_str())
                .collect::<String>()
        }
        "zcode" | "gemini" => {
            let value: Value = serde_json::from_str(out).map_err(|_| invalid())?;
            if !value["error"].is_null()
                || value["projection"]["status"]
                    .as_str()
                    .is_some_and(|s| s != "idle" && s != "completed")
            {
                return Err(failure(&value.to_string(), native));
            }
            value["response"].as_str().ok_or_else(invalid)?.to_string()
        }
        "antigravity" => {
            let list = records(out);
            let last = list
                .iter()
                .rev()
                .find(|r| r["event"] == "result")
                .ok_or_else(invalid)?;
            let result = &last["result"];
            if list.iter().any(|event| {
                matches!(event["event"].as_str(), Some("input_truncated" | "output_truncated" | "context_truncated"))
                    || truncated(event) || truncated(&event["step_update"]) || truncated(&event["result"])
            }) {
                return Err("Antigravity 报告输入或回复被截断，未采用不完整的结果。".into());
            }
            if result["status"] != "SUCCESS" && result["status"] != "OK" {
                return Err(failure(&result.to_string(), native));
            }
            result["response"].as_str().ok_or_else(invalid)?.into()
        }
        "opencode" => {
            let list = records(out);
            if list
                .iter()
                .any(|m| m["type"] == "error" || m["part"]["reason"] == "length")
            {
                return Err(failure(out, native));
            }
            list.iter()
                .filter(|v| v["type"] == "text")
                .filter_map(|v| v["part"]["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        }
        "kimi" => {
            let list = records(out);
            if list
                .iter()
                .any(|m| m["type"] == "error" || m["role"] == "error")
            {
                return Err(failure(out, native));
            }
            let last = list
                .iter()
                .rev()
                .find(|v| v["role"] == "assistant")
                .ok_or_else(invalid)?;
            if let Some(s) = last["content"].as_str() {
                s.to_owned()
            } else {
                last["content"]
                    .as_array()
                    .ok_or_else(invalid)?
                    .iter()
                    .filter(|c| c["type"] == "text")
                    .filter_map(|p| p["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n")
            }
        }
        "zulu" => {
            // The task format has local session metadata above the final Markdown answer.
            let data = out.replace("\r\n", "\n");
            let (meta, answer) = data
                .strip_prefix("---\n")
                .and_then(|v| v.split_once("\n---\n"))
                .ok_or_else(invalid)?;
            if !meta.lines().any(|l| l.trim() == "status: ok") {
                return Err(invalid());
            }
            answer.to_owned()
        }
        "vibe" | "copilot" | "grok" | "codex" | "trae" | "minimax" | "kiro" | "perplexity" => {
            out.to_owned()
        }
        _ => return Err(invalid()),
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(invalid());
    }
    // The subprocess stream is bounded separately. Accept its complete answer.
    Ok(trimmed.to_owned())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn agy_explicit_truncation_beats_success_and_complete_long_text_survives() {
        let original = format!("truncated 123 bytes\n{}\n尾", "字".repeat(180_000));
        let mut ok = serde_json::json!({"event":"result","result":{"status":"SUCCESS","response":original}});
        assert_eq!(parse("antigravity",&ok.to_string(),true).unwrap(),original);
        for key in ["input_truncated","output_truncated","context_truncated"] {
            let stream = format!("{}\n{ok}",serde_json::json!({"event":key}));
            assert!(parse("antigravity",&stream,true).unwrap_err().contains("被截断"));
        }
        ok["result"]["finish_reason"] = "MAX_TOKENS".into();
        assert!(parse("antigravity",&ok.to_string(),true).is_err());
    }
    #[test]
    fn final_only() {
        let a = r#"[{"type":"system","secret":"unused"},{"type":"result","subtype":"success","result":"OK"}]"#;
        for e in ["claude", "qwen", "workbuddy", "qoder"] {
            assert_eq!(parse(e, a, false).unwrap(), "OK")
        }
        assert_eq!(parse("kimi","{\"role\":\"assistant\",\"content\":\"OK\"}\n{\"role\":\"meta\",\"content\":\"private\"}",true).unwrap(),"OK");
        assert_eq!(parse("opencode","{\"type\":\"reasoning\",\"part\":{\"text\":\"private\"}}\n{\"type\":\"text\",\"part\":{\"text\":\"OK\"}}",true).unwrap(),"OK");
        assert!(parse("workbuddy", r#"{"is_error":true,"result":"no"}"#, true).is_err());
        assert!(parse(
            "antigravity",
            r#"{"event":"result","result":{"status":"ERROR","response":"no"}}"#,
            true
        )
        .is_err());
        let incomplete = parse(
            "workbuddy",
            r#"{"type":"result","subtype":"success","stop_reason":"max_tokens","result":"prefix"}"#,
            false,
        )
        .unwrap_err();
        assert!(incomplete.contains("未返回完整") && incomplete.contains("阻断"));
        assert!(parse(
            "zcode",
            r#"{"response":"bad","projection":{"status":"failed"}}"#,
            true
        )
        .is_err());
        assert!(parse("opencode", "not-json", true).is_err());
        assert!(!failure("error token=do-not-echo", false).contains("do-not-echo"));
    }
}
