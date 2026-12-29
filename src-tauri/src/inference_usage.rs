//! A meter belongs to one transport invocation, never to a reused UI slot.
//! Only allow-listed counters and verified model names can cross this boundary.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub total: Option<u64>,
    pub cached: Option<u64>,
    pub cache_write: Option<u64>,
    pub reasoning: Option<u64>,
    pub non_cached: Option<u64>,
}

fn number(v: &Value) -> Option<u64> {
    v.as_u64().filter(|n| *n <= 9_007_199_254_740_991)
}

impl Tokens {
    fn read(v: &Value, codex: bool) -> Option<Self> {
        let mut t = Self::default();
        if v.is_null() {
            return None;
        }
        let inclusive = if codex {
            t.input = number(&v["inputTokens"]);
            t.output = number(&v["outputTokens"]);
            t.total = number(&v["totalTokens"]);
            t.cached = number(&v["cachedInputTokens"]);
            t.reasoning = number(&v["reasoningOutputTokens"]);
            true
        } else {
            t.input = number(&v["prompt_tokens"]).or_else(|| number(&v["input_tokens"]));
            t.output = number(&v["completion_tokens"]).or_else(|| number(&v["output_tokens"]));
            t.total = number(&v["total_tokens"]);
            t.cached = number(&v["prompt_tokens_details"]["cached_tokens"])
                .or_else(|| number(&v["input_tokens_details"]["cached_tokens"]));
            let inclusive = t.cached.is_some() || v.get("cached_input_tokens").is_some();
            t.cached = t
                .cached
                .or_else(|| number(&v["cached_input_tokens"]))
                .or_else(|| number(&v["cache_read_input_tokens"]));
            t.cache_write = number(&v["cache_creation_input_tokens"]);
            t.reasoning = number(&v["completion_tokens_details"]["reasoning_tokens"])
                .or_else(|| number(&v["output_tokens_details"]["reasoning_tokens"]))
                .or_else(|| number(&v["reasoning_output_tokens"]));
            inclusive
        };
        if inclusive {
            t.non_cached = t.input.zip(t.cached).and_then(|(i, c)| i.checked_sub(c));
        }
        // Some clients bill cache separately. Never guess their total or subtract
        // a cache read from an input field with unknown inclusion semantics.
        if t.total.is_none()
            && v.get("cache_read_input_tokens").is_none()
            && v.get("cache_creation_input_tokens").is_none()
        {
            t.total = t
                .input
                .zip(t.output)
                .and_then(|(i, o)| i.checked_add(o))
                .filter(|n| *n <= 9_007_199_254_740_991);
        }
        (t != Self::default()).then_some(t)
    }

    fn combine(&self, other: &Self, add: bool) -> Option<Self> {
        let op = |x: Option<u64>, y: Option<u64>| match x.zip(y) {
            Some((x, y)) => if add {
                x.checked_add(y)
            } else {
                x.checked_sub(y)
            }
            .filter(|n| *n <= 9_007_199_254_740_991)
            .map(Some),
            None => Some(None),
        };
        let mut t = Self {
            input: op(self.input, other.input)?,
            output: op(self.output, other.output)?,
            total: op(self.total, other.total)?,
            cached: op(self.cached, other.cached)?,
            cache_write: op(self.cache_write, other.cache_write)?,
            reasoning: op(self.reasoning, other.reasoning)?,
            non_cached: None,
        };
        if self.non_cached.is_some() && other.non_cached.is_some() {
            t.non_cached = t.input.zip(t.cached).and_then(|(i, c)| i.checked_sub(c));
        }
        (t != Self::default()).then_some(t)
    }
}

#[derive(Default)]
pub struct Meter {
    pub sent: bool,
    pub model: Option<String>,
    provider: Option<Tokens>,
    deltas: Option<Tokens>,
    next: u64,
    gap: bool,
    client: Option<Tokens>,
    // Held only until this call ends. No cross-room or cross-account baseline.
    baseline: Option<(String, Tokens)>,
}
impl Meter {
    pub fn provider(&mut self, v: &Value) {
        self.model(v);
        if let Some(t) = Tokens::read(&v["usage"], false) {
            // An authoritative snapshot replaces all deltas and repeated tails.
            self.provider = Some(t);
        } else if let (Some(seq), Some(t)) = (
            number(&v["sequence_number"]),
            Tokens::read(&v["usage_delta"], false),
        ) {
            if seq < self.next {
                return;
            }
            if seq != self.next {
                self.gap = true;
                return;
            }
            self.next += 1;
            self.deltas = match self.deltas.take() {
                None => Some(t),
                Some(prev) => prev.combine(&t, true),
            };
            if self.deltas.is_none() {
                self.gap = true;
            }
        }
    }

    fn model(&mut self, v: &Value) {
        if let Some(model) = v["model"].as_str().filter(|m| {
            !m.is_empty()
                && m.len() <= 200
                && !m.contains(char::is_whitespace)
                && !m.contains(char::is_control)
        }) {
            self.model = Some(model.into());
        }
    }

    pub fn client(&mut self, engine: &str, v: &Value) {
        if !v["parent_tool_use_id"].is_null() {
            return;
        }
        let kind = v["type"].as_str().unwrap_or_default();
        let eligible = match engine {
            "codex" | "trae" | "perplexity" | "minimax" => kind == "turn.completed",
            "claude" | "qwen" | "qoder" | "workbuddy" | "cursor" | "gemini" => kind == "result",
            "dsh" => kind == "final",
            _ => false,
        };
        if eligible {
            if self.model.is_none() {
                self.model(v);
            }
            if let Some(t) = Tokens::read(&v["usage"], false) {
                self.client = Some(t);
            }
        }
    }

    pub fn acp(&mut self, usage: &Value) {
        self.client = Tokens::read(&serde_json::json!({
            "input_tokens":usage["inputTokens"],"output_tokens":usage["outputTokens"],
            "cache_read_input_tokens":usage["cachedReadTokens"],
            "cache_creation_input_tokens":usage["cachedWriteTokens"],
            "reasoning_tokens":usage["thoughtTokens"],"total_tokens":usage["totalTokens"]
        }), false);
    }

    pub fn thread(&mut self, id: &str, result: &Value) {
        self.model(result);
        self.baseline =
            Tokens::read(&result["thread"]["tokenUsage"]["total"], true).map(|t| (id.into(), t));
    }

    pub fn turn(&mut self, id: &str, v: &Value) {
        if let Some(last) = Tokens::read(&v["last"], true) {
            self.client = Some(last);
        } else if let Some(total) = Tokens::read(&v["total"], true) {
            self.client = self
                .baseline
                .as_ref()
                .filter(|(key, _)| key == id)
                .and_then(|(_, base)| total.combine(base, false));
        }
    }

    pub fn reading(&self) -> (Option<Tokens>, &'static str) {
        if let Some(t) = &self.provider {
            return (Some(t.clone()), "provider");
        }
        if let Some(t) = &self.client {
            return (Some(t.clone()), "client");
        }
        if !self.gap && self.deltas.is_some() {
            return (self.deltas.clone(), "delta");
        }
        (None, "unknown")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn explicit_deltas_are_idempotent_and_snapshots_win() {
        let mut m = Meter::default();
        for i in [0, 0, 1, 1] {
            m.provider(&json!({"sequence_number":i,"usage_delta":{"total_tokens":4}}));
        }
        assert_eq!(m.reading().0.unwrap().total, Some(8));
        m.provider(&json!({"sequence_number":3,"usage_delta":{"total_tokens":4}}));
        assert_eq!(m.reading().0, None);
        m.client(
            "claude",
            &json!({"type":"result","usage":{"total_tokens":13}}),
        );
        assert_eq!(m.reading().1, "client");
        for _ in 0..2 {
            m.provider(&json!({"usage":{"total_tokens":12}}));
        }
        m.client(
            "codex",
            &json!({"type":"turn.completed","usage":{"total_tokens":13}}),
        );
        assert_eq!(
            m.reading(),
            (
                Some(Tokens {
                    total: Some(12),
                    ..Default::default()
                }),
                "provider"
            )
        );
    }
    #[test]
    fn terminal_events_only_and_ambiguous_cache_is_not_subtracted() {
        let mut m = Meter::default();
        let mut event = json!({"type":"assistant","usage":{"input_tokens":10000,"output_tokens":12,
            "cache_read_input_tokens":8000}});
        m.client("claude", &event);
        event["type"] = json!("result");
        m.client("unstructured", &event);
        assert_eq!(m.reading().0, None);
        m.client("claude", &event);
        let t = m.reading().0.unwrap();
        assert_eq!(
            (t.input, t.cached, t.non_cached, t.total),
            (Some(10000), Some(8000), None, None)
        );
        assert!(Tokens::read(&json!({"total_tokens":-1}), false).is_none());
    }
    #[test]
    fn thread_deltas_require_a_matching_valid_baseline_or_known_last_turn() {
        let mut m = Meter::default();
        let usage = json!({"total":{"inputTokens":100,"cachedInputTokens":80,"outputTokens":30}});
        m.turn("t", &usage);
        assert!(m.reading().0.is_none());
        m.thread(
            "t",
            &json!({"model":"a","thread":{"tokenUsage":{"total":{
            "inputTokens":50,"cachedInputTokens":40,"outputTokens":10}}}}),
        );
        m.turn("other", &usage);
        assert!(m.reading().0.is_none());
        m.turn("t", &usage);
        let t = m.reading().0.unwrap();
        assert_eq!((t.total, t.non_cached), (Some(70), Some(10)));
        m.turn("t", &json!({"total":{"inputTokens":2,"outputTokens":21}}));
        assert!(m.reading().0.is_none());
        m.turn(
            "t",
            &json!({"last":{"totalTokens":77},"total":{"totalTokens":999}}),
        );
        assert_eq!(m.reading().0.unwrap().total, Some(77));
    }
}
