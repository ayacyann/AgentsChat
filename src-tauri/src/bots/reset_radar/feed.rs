use super::*;
use chrono::{DateTime, FixedOffset, TimeZone};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Feed {
    DidReset,
    Gemini,
}

impl Feed {
    pub(super) fn url(self) -> &'static str {
        match self {
            Self::DidReset => "https://didreset.com/api/timeline",
            Self::Gemini => "https://www.geminireset.net/api/v1/events.json",
        }
    }

    pub(super) async fn fetch(self, client: &reqwest::Client) -> Result<Vec<Event>> {
        let mut response = client.get(self.url()).send().await?.error_for_status()?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(bytes.len() + chunk.len() <= 2_000_000, "公告数据过大");
            bytes.extend_from_slice(&chunk);
        }
        self.parse(&serde_json::from_slice(&bytes)?)
    }

    pub(super) fn parse(self, data: &Value) -> Result<Vec<Event>> {
        let rows = data["events"].as_array().context("未找到公告列表")?;
        let mut events: Vec<_> = rows
            .iter()
            .filter_map(|row| parse_event(self, row))
            .collect();
        ensure!(!events.is_empty(), "没有可识别的公告");
        events.sort_by_key(|event| std::cmp::Reverse(event.at));
        let mut seen = HashSet::new();
        events.retain(|event| seen.insert((event.product, event.post_id().to_owned())));
        Ok(events)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Event {
    pub product: Product,
    pub url: String,
    pub at: i64,
    pub label: String,
    pub details: String,
    pub expected: Option<i64>,
    pub completed: bool,
    pub signal: bool,
}

pub(super) fn beijing(at: i64) -> String {
    DateTime::from_timestamp_millis(at)
        .map(|value| {
            value
                .with_timezone(&FixedOffset::east_opt(8 * 3600).unwrap())
                .format("%Y-%m-%d %H:%M")
                .to_string()
        })
        .unwrap_or_else(|| "时间待核实".into())
}

impl Event {
    pub fn post_id(&self) -> &str {
        self.url.rsplit('/').next().unwrap_or_default()
    }

    // Different handles sometimes relay the same official announcement.
    pub fn repeats(&self, earlier: &Self) -> bool {
        self.product == earlier.product
            && self.label == earlier.label
            && self.expected == earlier.expected
            && (self.expected.is_some()
                || (self.at.abs_diff(earlier.at) <= 3_600_000 && self.details == earlier.details))
    }

    pub fn title(&self) -> String {
        let mut title = format!("{} · {}", self.product.name(), self.label);
        if let Some(at) = self.expected {
            title.push_str(&format!(" · 预计 {} 左右（北京时间）", beijing(at)));
        }
        title
    }

    pub fn line(&self) -> String {
        let account = self.url.split('/').nth(3).unwrap_or_default();
        format!(
            "{}\n发布于 {} · @{} · {}\n{}",
            self.title(),
            beijing(self.at),
            account,
            self.details,
            self.url
        )
    }
}

// X post IDs encode the publication time. A feed's ingestion date may be a day later.
fn original_time(id: &str) -> Option<i64> {
    if !(18..=19).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ms = (id.parse::<u64>().ok()? >> 22) as i64 + 1_288_834_974_657;
    (ms >= 1_704_067_200_000 && ms < 4_102_444_800_000).then_some(ms)
}

// Only resolve an explicit clock + offset. Do not invent a time for “soon”, “EOD” or ambiguous PT.
fn expected_time(text: &str, at: i64) -> Option<i64> {
    let cleaned = text.replace([',', '.', '\n', '(', ')'], " ");
    let tokens: Vec<_> = cleaned.split_whitespace().collect();
    let (i, zone) = tokens.iter().enumerate().find_map(|(i, token)| {
        Some((
            i,
            match *token {
                "pst" => -8,
                "pdt" => -7,
                "utc" | "gmt" => 0,
                _ => return None,
            },
        ))
    })?;
    let mut clock = *tokens.get(i.checked_sub(1)?)?;
    let suffix = if matches!(clock, "am" | "pm") {
        let meridian = clock;
        clock = *tokens.get(i.checked_sub(2)?)?;
        meridian
    } else if let Some(rest) = clock.strip_suffix("pm") {
        clock = rest;
        "pm"
    } else if let Some(rest) = clock.strip_suffix("am") {
        clock = rest;
        "am"
    } else if clock.contains(':') {
        ""
    } else {
        return None;
    };
    let (hour, minute) = clock.split_once(':').unwrap_or((clock, "00"));
    let mut hour: u32 = hour.parse().ok()?;
    if !suffix.is_empty() {
        if !(1..=12).contains(&hour) {
            return None;
        }
        hour = hour % 12 + if suffix == "pm" { 12 } else { 0 };
    }
    let offset = FixedOffset::east_opt(zone * 3600)?;
    let mut day = DateTime::from_timestamp_millis(at)?
        .with_timezone(&offset)
        .date_naive();
    if tokens.contains(&"tomorrow") {
        day = day.succ_opt()?;
    } else if !tokens.contains(&"today") {
        return None;
    }
    let instant = offset
        .from_local_datetime(&day.and_hms_opt(hour, minute.parse().ok()?, 0)?)
        .single()?
        .timestamp_millis();
    (instant > at).then_some(instant)
}

fn parse_event(feed: Feed, row: &Value) -> Option<Event> {
    let (product, url, account, summary) = match feed {
        Feed::DidReset => (
            match row["provider"].as_str()? {
                "codex" => Product::Codex,
                "claude" => Product::Claude,
                _ => return None,
            },
            &row["sourceUrl"],
            &row["sourceAccount"],
            &row["summary"],
        ),
        Feed::Gemini => (
            Product::Antigravity,
            &row["source"],
            &row["author"],
            &row["quote"],
        ),
    };
    let url = url.as_str()?;
    let (handle, id) = url.strip_prefix("https://x.com/")?.split_once("/status/")?;
    let known: &[&str] = match product {
        Product::Codex => &[
            "thsottiaux",
            "OpenAIDevs",
            "OpenAI",
            "embirico",
            "nickbaumann_",
        ],
        Product::Claude => &[
            "ClaudeDevs",
            "lydiahallie",
            "claudeai",
            "AnthropicAI",
            "bcherny",
            "alexalbert__",
        ],
        Product::Antigravity => &[
            "_mohansolo",
            "_anshulr",
            "antigravity",
            "GoogleAIDevs",
            "kevinhou22",
        ],
    };
    if !known.iter().any(|name| handle.eq_ignore_ascii_case(name))
        || !account
            .as_str()?
            .trim_start_matches('@')
            .eq_ignore_ascii_case(handle)
    {
        return None;
    }
    let at = original_time(id)?;
    let summary = summary.as_str().or_else(|| row["title"].as_str())?;
    let text = summary.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    let effective = row["effectiveAt"]
        .as_str()
        .and_then(|v| DateTime::parse_from_rfc3339(v).ok())
        .map(|v| v.timestamp_millis())
        .filter(|v| *v > at);
    let kind = row["kind"].as_str()?;
    let expected = matches!(kind, "tease" | "promise" | "reset")
        .then(|| effective.or_else(|| expected_time(&text, at)))
        .flatten();
    let complete = has(&[
        "all done",
        "reset landed",
        "reset is done",
        "have reset",
        "we've reset",
        "we’ve reset",
        "all propagated",
    ]);
    let planned = expected.is_some()
        || has(&[
            "tomorrow",
            "by eod",
            "will reset",
            "reset later",
            "reset at ",
        ]);
    let label = match kind {
        "banked" => "额外重置权益",
        "boost" => "临时额度提升",
        "limit" => "额度规则调整",
        "tease" | "promise" | "reset"
            if has(&["cancelled", "canceled", "postponed", "delayed"]) =>
        {
            "重置计划变更"
        }
        "reset" if complete && planned => "已重置，另有下次预告",
        "reset" | "tease" | "promise" if planned || kind == "promise" => "重置预告",
        "tease" => "待核实线索",
        "reset"
            if !complete && has(&["rolling out", "propagating", "resetting ", "in progress"]) =>
        {
            "正在重置"
        }
        "reset" => "已重置（据公告）",
        _ => return None,
    };
    let mut tags: Vec<&str> = Vec::new();
    if let Some(audience) = row["audience"].as_array() {
        tags.extend(audience.iter().filter_map(Value::as_str).take(6));
    }
    let words = text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .collect::<HashSet<_>>();
    if tags.is_empty() {
        for plan in [
            "Pro",
            "Max",
            "Ultra",
            "Plus",
            "Team",
            "Enterprise",
            "Business",
        ] {
            if words.contains(plan.to_ascii_lowercase().as_str()) {
                tags.push(plan);
            }
        }
    }
    if let Some(scope) = row["scope"].as_str() {
        if !scope.is_empty() {
            match scope {
                "global" if tags.is_empty() => tags.push("全局"),
                "all" if tags.is_empty() => tags.push("全部用户"),
                "global" | "all" => (),
                s => tags.push(s),
            }
        }
    }
    if has(&["weekly", "week limit"]) {
        tags.push("周额度");
    }
    if has(&["5-hour", "5 hour", "5h limit"]) {
        tags.push("5 小时额度");
    }
    if text.contains("gemini") {
        tags.push("Gemini");
    }
    let short = |s: &str, limit| {
        s.split_whitespace()
            .filter(|word| !word.contains("://"))
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .filter(|c| !c.is_control())
            .take(limit)
            .collect::<String>()
    };
    let mut details = short(&tags.join(" / "), 100);
    if !details.is_empty() {
        details.push_str(" · ");
    }
    details.push_str(&short(summary, 240));
    Some(Event {
        product,
        url: url.into(),
        at,
        label: label.into(),
        details,
        expected: if label == "重置计划变更" {
            None
        } else {
            expected
        },
        completed: label.starts_with("已重置"),
        signal: label != "待核实线索",
    })
}
