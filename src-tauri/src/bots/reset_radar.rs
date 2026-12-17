use super::*;
use chrono::Utc;
use feed::{beijing, Event, Feed};

mod feed;
#[cfg(test)]
mod tests;

pub(super) const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS bot_reset_cache (source TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bot_reset_subscriptions (
    bot TEXT NOT NULL, product TEXT NOT NULL, seeded INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bot, product)
);";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Product {
    Claude,
    Codex,
    Antigravity,
}
const PRODUCTS: [Product; 3] = [Product::Claude, Product::Codex, Product::Antigravity];

impl Product {
    fn name(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Antigravity => "Google Antigravity",
        }
    }

    fn feed(self) -> Feed {
        match self {
            Self::Antigravity => Feed::Gemini,
            _ => Feed::DidReset,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Preferences {
    products: Vec<Product>,
    desktop: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            products: PRODUCTS.to_vec(),
            desktop: true,
        }
    }
}

pub(super) fn template() -> BotProfile {
    BotProfile {
        id: None,
        name: "重置雷达小助理".into(),
        avatar: "compass-navigator".into(),
        instructions:
            "免费跟踪 Claude Code、Codex 和 Google Antigravity 的额度重置公告，按北京时间提醒。"
                .into(),
        directory: None,
        agent: Agent::Codex,
        permission: Some(ChatPermission::CodexAsk),
        model: None,
        reasoning: None,
        skills: vec![],
        mcp_servers: vec![],
        routing_keywords: vec!["重置".into(), "额度".into(), "reset".into()],
        reset_radar: Some(Preferences::default()),
    }
}

// Re-enabling a product seeds a fresh snapshot instead of delivering the paused backlog.
pub(super) fn configure(db: &Connection, id: Uuid, prefs: Option<&Preferences>) -> Result<()> {
    let products = prefs.map_or(&[][..], |p| &p.products[..]);
    ensure!(
        products.len() == products.iter().collect::<HashSet<_>>().len(),
        "请勿重复订阅同一产品"
    );
    if products.is_empty() {
        db.execute(
            "DELETE FROM bot_reset_subscriptions WHERE bot=?1",
            [id.to_string()],
        )?;
        return Ok(());
    }
    let now = Utc::now().timestamp_millis();
    let mut initial = vec![];
    for product in PRODUCTS {
        if !products.contains(&product) {
            db.execute(
                "DELETE FROM bot_reset_subscriptions WHERE bot=?1 AND product=?2",
                params![id.to_string(), product.name()],
            )?;
        } else if db.execute(
            "INSERT OR IGNORE INTO bot_reset_subscriptions(bot,product) VALUES (?1,?2)",
            params![id.to_string(), product.name()],
        )? > 0
        {
            let cache = Cache::read(db, product.feed())?;
            if cache.next > now {
                if cache.failures > 0 {
                    initial.push(cache.status(product));
                } else if let Some(line) = cache.seed(db, id, product)? {
                    initial.push(line);
                }
            }
        }
    }
    if !initial.is_empty() {
        insert_reply(db, id, Uuid::new_v4(), "", None, initial.join("\n\n"), now)?;
    }
    Ok(())
}

#[derive(Default, Serialize, Deserialize)]
struct Cache {
    checked: i64,
    next: i64,
    failures: u32,
    events: Vec<Event>,
}

impl Cache {
    fn seed(&self, db: &Connection, id: Uuid, product: Product) -> Result<Option<String>> {
        let first = db.execute(
            "UPDATE bot_reset_subscriptions SET seeded=1 WHERE bot=?1 AND product=?2 AND seeded=0",
            params![id.to_string(), product.name()],
        )?;
        if first == 0 {
            return Ok(None);
        }
        let recent = self
            .events
            .iter()
            .find(|e| e.product == product && e.signal);
        Ok(Some(match recent {
            Some(event) => format!("已开启监控 · 最近公告（北京时间）\n{}", event.line()),
            None => format!("{} 已开启监控，暂无公告。", product.name()),
        }))
    }

    fn read(db: &Connection, feed: Feed) -> Result<Self> {
        let json: Option<String> = db
            .query_row(
                "SELECT payload FROM bot_reset_cache WHERE source=?1",
                [feed.url()],
                |r| r.get(0),
            )
            .optional()?;
        Ok(json
            .map(|raw| serde_json::from_str(&raw))
            .transpose()?
            .unwrap_or_default())
    }

    fn status(&self, product: Product) -> String {
        let mut state = if self.checked == 0 {
            "等待首次同步".into()
        } else {
            format!("上次同步 {}", beijing(self.checked))
        };
        if self.failures > 0 {
            state.push_str(&format!("，同步失败，将于 {} 重试", beijing(self.next)));
        }
        format!("{} · {state}", product.name())
    }

    fn update(&mut self, result: Result<Vec<Event>>, now: i64) -> Vec<Event> {
        let incoming = match result {
            Ok(events) => events,
            Err(error) => {
                tracing::warn!("重置雷达读取公告失败：{error:#}");
                self.failures = self.failures.saturating_add(1);
                self.next = now + 60_000 * (1 << (self.failures - 1).min(5));
                return vec![];
            }
        };
        let mut changed = vec![];
        for event in incoming {
            let old = self
                .events
                .iter()
                .position(|e| e.product == event.product && e.post_id() == event.post_id());
            // Copy edits and repeated snapshots do not trigger another notification.
            let different = old.is_none_or(|i| {
                let e = &self.events[i];
                e.label != event.label || e.expected != event.expected
            });
            if let Some(i) = old {
                self.events.remove(i);
            }
            if different && event.signal && !self.events.iter().any(|e| event.repeats(e)) {
                changed.push(event.clone());
            }
            self.events.push(event);
        }
        self.events.sort_by_key(|event| std::cmp::Reverse(event.at));
        // Keep the history across shorter responses; do not discard a quieter product's history.
        let mut counts = HashMap::new();
        self.events.retain(|event| {
            let count = counts.entry(event.product).or_insert(0);
            *count += 1;
            *count <= 500
        });
        changed.retain(|event| self.events.iter().any(|kept| kept.url == event.url));
        self.checked = now;
        self.next = now + 300_000;
        self.failures = 0;
        changed
    }
}

fn insert_reply(
    db: &Connection,
    bot: Uuid,
    id: Uuid,
    prompt: &str,
    reply_to: Option<Uuid>,
    reply: String,
    now: i64,
) -> Result<()> {
    // No runs: the scheduler must never dispatch feed data to an Agent or execute tools.
    let message = BotMessage {
        id,
        text: prompt.into(),
        radar_reply: Some(reply),
        created_at: now,
        reply_to,
        attachments: vec![],
        parallel: false,
        directory: PathBuf::new(),
        skill: None,
        quiet: false,
        report: None,
        handoff: false,
        delegation: None,
        delegated_message_id: None,
        feishu_session: None,
        telegram_session: None,
        discord_session: None,
        runs: vec![],
    };
    db.execute(
        "INSERT OR IGNORE INTO bot_messages(scope,id,payload) VALUES (?1,?2,?3)",
        params![
            MemoryScope::Bot { id: bot }.key(),
            id.to_string(),
            serde_json::to_string(&message)?
        ],
    )?;
    Ok(())
}

// Local, explicit desktop chat only. Routine, IM and group routing stay independent.
pub(super) fn answer(db: &Connection, input: &BotMessageInput) -> Result<bool> {
    let MemoryScope::Bot { id } = input.scope else {
        return Ok(false);
    };
    if input.skill.is_some() || !input.attachments.is_empty() || input.text.starts_with("/agent ") {
        return Ok(false);
    }
    let Some(prefs) = find_profile(db, id)?.and_then(|p| p.reset_radar) else {
        return Ok(false);
    };
    ensure!(
        !input.parallel && !input.report_back,
        "雷达查询仅支持普通私聊"
    );
    if let Some(target) = input.reply_to {
        ensure!(
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM bot_messages WHERE scope=?1 AND id=?2)",
                params![input.scope.key(), target.to_string()],
                |row| row.get::<_, bool>(0)
            )?,
            "当前会话内找不到引用消息"
        );
    }
    let query = input.text.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|s| query.contains(s));
    let mut selected = Vec::new();
    if has(&["claude", "克劳德"]) {
        selected.push(Product::Claude);
    }
    if has(&["codex", "tibo"]) {
        selected.push(Product::Codex);
    }
    if has(&["antigravity", "反重力", "gemini", "谷歌"]) {
        selected.push(Product::Antigravity);
    }
    if selected.is_empty() {
        selected.clone_from(&prefs.products);
    }
    let history = has(&["历史", "记录", "history", "最近几次"]);
    let last = has(&["上次", "上一次", "最近一次", "last reset"]);
    let plan = !history && has(&["下次", "下一次", "预告", "next"]);
    let status = has(&["状态", "监控", "同步", "status"]);
    let now = Utc::now().timestamp_millis();
    let mut lines = vec![];
    for product in selected {
        if !prefs.products.contains(&product) {
            lines.push(format!("{} 已暂停，可在 Bot 设置中开启。", product.name()));
            continue;
        }
        let cache = Cache::read(db, product.feed())?;
        lines.push(cache.status(product));
        if status {
            continue;
        }
        let events = cache
            .events
            .iter()
            .filter(|e| e.product == product && (history || e.signal))
            // A subsequent correction or cancellation supersedes the previous forecast.
            .take_while(|e| !plan || e.label != "重置计划变更")
            .filter(|e| (!last || e.completed) && (!plan || e.expected.is_some_and(|t| t > now)))
            .take(if history { 10 } else { 1 })
            .map(Event::line)
            .collect::<Vec<_>>();
        if events.is_empty() {
            lines.push(
                if plan {
                    "暂无明确时间的后续预告。"
                } else {
                    "暂无匹配公告。"
                }
                .into(),
            );
        } else {
            lines.extend(events);
        }
    }
    if lines.is_empty() {
        lines.push("监控已暂停，可在 Bot 设置中重新选择产品。".into());
    }
    lines.push("以上为北京时间，依据公开公告整理，不代表个人额度。可问「Codex 上次重置」「Claude 历史」「同步状态」。订阅请在 Bot 设置中修改。".into());
    insert_reply(
        db,
        id,
        input.id,
        &input.text,
        input.reply_to,
        lines.join("\n\n"),
        now,
    )?;
    Ok(true)
}

#[derive(Serialize)]
pub(crate) struct Notice {
    id: String,
    title: String,
    body: String,
    url: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Update {
    changed: bool,
    notices: Vec<Notice>,
}

fn subscribers(db: &Connection) -> Result<Vec<BotProfile>> {
    list_json(
        db,
        "SELECT payload FROM bot_profiles WHERE id IN (SELECT bot FROM bot_reset_subscriptions)",
        [],
    )
}

fn due(db: &Connection, now: i64) -> Result<Vec<Feed>> {
    let profiles = subscribers(db)?;
    let mut sources = Vec::new();
    for feed in [Feed::DidReset, Feed::Gemini] {
        if profiles
            .iter()
            .filter_map(|p| p.reset_radar.as_ref())
            .any(|p| p.products.iter().any(|product| product.feed() == feed))
            && Cache::read(db, feed)?.next <= now
        {
            sources.push(feed);
        }
    }
    Ok(sources)
}

fn apply(store: &BotStore, results: Vec<(Feed, Result<Vec<Event>>)>, now: i64) -> Result<Update> {
    let mut db = store.connect()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Re-read subscriptions after IO so that a disabled product cannot send a late alert.
    let profiles = subscribers(&tx)?;
    let mut messages: HashMap<Uuid, Vec<String>> = HashMap::new();
    let mut desktop = Vec::new();
    for (feed, result) in results {
        let mut cache = Cache::read(&tx, feed)?;
        if cache.next > now {
            continue;
        }
        let was_failing = cache.failures > 0;
        let changed = cache.update(result, now);
        tx.execute(
            "INSERT OR REPLACE INTO bot_reset_cache(source,payload) VALUES (?1,?2)",
            params![feed.url(), serde_json::to_string(&cache)?],
        )?;
        for profile in &profiles {
            let (Some(id), Some(prefs)) = (profile.id, &profile.reset_radar) else {
                continue;
            };
            for &product in prefs.products.iter().filter(|p| p.feed() == feed) {
                let lines = messages.entry(id).or_default();
                if cache.failures > 0 {
                    if !was_failing {
                        lines.push(cache.status(product));
                    }
                    continue;
                }
                if let Some(line) = cache.seed(&tx, id, product)? {
                    lines.push(line);
                } else {
                    if was_failing {
                        lines.push(format!("{} 已恢复同步。", product.name()));
                    }
                    for event in changed.iter().filter(|e| e.product == product).take(10) {
                        lines.push(event.line());
                        if prefs.desktop && !desktop.iter().any(|e: &Event| e.url == event.url) {
                            desktop.push(event.clone());
                        }
                    }
                }
            }
        }
    }
    let mut update = Update::default();
    for (id, mut lines) in messages {
        if lines.is_empty() {
            continue;
        }
        lines.push("北京时间 · 公开公告仅供参考。发送「历史」或「同步状态」查询。".into());
        insert_reply(&tx, id, Uuid::new_v4(), "", None, lines.join("\n\n"), now)?;
        update.changed = true;
    }
    if let Some(event) = desktop.iter().max_by_key(|e| e.at) {
        let title = if desktop.len() == 1 {
            "重置雷达小助理".into()
        } else {
            format!("重置雷达 · {} 条新公告", desktop.len())
        };
        update.notices.push(Notice {
            id: format!("reset:{}:{}", event.url, now),
            title,
            body: event.title(),
            url: event.url.clone(),
        });
    }
    tx.commit()?;
    Ok(update)
}

#[tauri::command]
pub(crate) async fn check_bot_reset_radar(store: State<'_, BotStore>) -> Result<Update, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let Ok(_guard) = LOCK.try_lock() else {
        return Ok(Update::default());
    };
    sync(store.path.clone()).await
}

async fn sync(path: PathBuf) -> Result<Update, String> {
    let check = path.clone();
    let sources = crate::blocking_command(move || {
        if !check.is_file() {
            return Ok(vec![]);
        }
        BotStore::new(check)
            .connect()
            .and_then(|db| due(&db, Utc::now().timestamp_millis()))
            .map_err(crate::to_err)
    })
    .await?;
    if sources.is_empty() {
        return Ok(Update::default());
    }
    let client = reqwest::Client::builder()
        .user_agent("CrewVela/reset-radar")
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(crate::to_err)?;
    let results = futures_util::future::join_all(sources.into_iter().map(|feed| {
        let client = &client;
        async move { (feed, feed.fetch(client).await) }
    }))
    .await;
    crate::blocking_command(move || {
        apply(&BotStore::new(path), results, Utc::now().timestamp_millis()).map_err(crate::to_err)
    })
    .await
}
