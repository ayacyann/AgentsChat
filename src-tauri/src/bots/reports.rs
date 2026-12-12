//! Local daily reports derived from existing records.
use super::*;
use chrono::{Days, Local, NaiveDate, NaiveTime, TimeZone};
use std::collections::{BTreeMap, HashMap, HashSet};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS bot_report_settings (
        id INTEGER PRIMARY KEY CHECK (id=1),
        enabled INTEGER NOT NULL,
        hour INTEGER NOT NULL,
        minute INTEGER NOT NULL,
        eligible_from INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bot_reports (
        date TEXT PRIMARY KEY,
        scheduled_at INTEGER,
        generated_at INTEGER NOT NULL,
        read_at INTEGER,
        payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bot_reports_unread ON bot_reports(date) WHERE read_at IS NULL;
";

const MAX_REPORTS_PAGE: u32 = 30;
const MAX_ENTRIES_PER_KIND: usize = 24;
static REPORT_BUILD: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReportSettings {
    enabled: bool,
    hour: u32,
    minute: u32,
}

impl Default for ReportSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            hour: 18,
            minute: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Schedule {
    settings: ReportSettings,
    eligible_from: i64,
}

fn schedule(db: &Connection) -> Result<Schedule> {
    Ok(db
        .query_row(
            "SELECT enabled,hour,minute,eligible_from FROM bot_report_settings WHERE id=1",
            [],
            |row| {
                Ok(Schedule {
                    settings: ReportSettings {
                        enabled: row.get(0)?,
                        hour: row.get(1)?,
                        minute: row.get(2)?,
                    },
                    eligible_from: row.get(3)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

fn save_settings(
    db: &mut Connection,
    settings: ReportSettings,
    now: i64,
) -> Result<ReportSettings> {
    ensure!(
        settings.hour < 24 && settings.minute < 60,
        "请选择有效的日报时间"
    );
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let previous = schedule(&tx)?;
    if settings != previous.settings {
        tx.execute(
            "INSERT INTO bot_report_settings (id,enabled,hour,minute,eligible_from)
             VALUES (1,?1,?2,?3,?4)
             ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, hour=excluded.hour,
                 minute=excluded.minute, eligible_from=excluded.eligible_from",
            params![settings.enabled, settings.hour, settings.minute, now],
        )?;
    }
    tx.commit()?;
    Ok(settings)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Window {
    date: NaiveDate,
    from_at: i64,
    to_at: i64,
}

impl Window {
    fn includes(self, at: Option<i64>) -> bool {
        at.is_some_and(|at| self.from_at < at && at <= self.to_at)
    }

    fn retain_previous(mut self, previous: Option<&BotReport>) -> Self {
        if let Some(previous) = previous {
            self.from_at = self.from_at.min(previous.from_at);
            self.to_at = self.to_at.max(previous.to_at);
        }
        self
    }
}

// Use one plan point per local date, including a repeated DST hour. If the
// selected minute is skipped, use the next valid local minute that day.
fn time_on<T: TimeZone>(zone: &T, date: NaiveDate, hour: u32, minute: u32) -> Option<i64> {
    let start = NaiveTime::from_hms_opt(hour, minute, 0)?;
    let mut time = date.and_time(start);
    while time.date() == date {
        if let Some(local) = zone.from_local_datetime(&time).earliest() {
            return Some(local.timestamp_millis());
        }
        time = time.checked_add_signed(chrono::Duration::minutes(1))?;
    }
    None
}

fn last_boundary<T: TimeZone>(
    zone: &T,
    day: NaiveDate,
    settings: ReportSettings,
    until: i64,
) -> Option<(NaiveDate, i64)> {
    let mut date = day;
    for _ in 0..4 {
        if let Some(at) =
            time_on(zone, date, settings.hour, settings.minute).filter(|at| *at <= until)
        {
            return Some((date, at));
        }
        date = date.checked_sub_days(Days::new(1))?;
    }
    None
}

fn scheduled_window<T: TimeZone>(zone: &T, now: i64, active: Schedule) -> Option<Window> {
    if !active.settings.enabled {
        return None;
    }
    let today = zone.timestamp_millis_opt(now).single()?.date_naive();
    let (date, to_at) = last_boundary(zone, today, active.settings, now)?;
    if to_at < active.eligible_from {
        return None;
    }
    let (_, from_at) = last_boundary(zone, date, active.settings, to_at.checked_sub(1)?)?;
    Some(Window {
        date,
        from_at: from_at.max(active.eligible_from),
        to_at,
    })
}

fn date_key(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

fn valid_date(value: &str) -> Result<NaiveDate> {
    let parsed = NaiveDate::parse_from_str(value, "%Y-%m-%d").context("日报日期无效")?;
    ensure!(date_key(parsed) == value, "日报日期无效");
    Ok(parsed)
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Completed,
    Problem,
    Attention,
    GroupTask,
    MissedRoutine,
}

const KINDS: [Kind; 5] = [
    Kind::Completed,
    Kind::Problem,
    Kind::Attention,
    Kind::GroupTask,
    Kind::MissedRoutine,
];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Count {
    kind: Kind,
    total: u64,
    in_window: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    kind: Kind,
    state: String,
    scope: MemoryScope,
    scope_name: String,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<i64>,
    new_in_window: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    in_window_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    routine_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    github_write_id: Option<Uuid>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BotReport {
    date: String,
    from_at: i64,
    to_at: i64,
    generated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    read_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    scheduled_at: Option<i64>,
    counts: Vec<Count>,
    entries: Vec<Entry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReportList {
    reports: Vec<BotReport>,
    unread_count: u32,
    has_more: bool,
}

struct ScopeInfo {
    scope: MemoryScope,
    name: String,
    archived: bool,
}

fn scopes(db: &Connection) -> Result<HashMap<String, ScopeInfo>> {
    let bots: Vec<BotProfile> = list_json(db, "SELECT payload FROM bot_profiles", [])?;
    let groups: Vec<BotGroup> = list_json(db, "SELECT payload FROM bot_groups", [])?;
    Ok(bots
        .into_iter()
        .filter_map(|bot| {
            Some(ScopeInfo {
                scope: MemoryScope::Bot { id: bot.id? },
                name: display_title(&bot.name, "Bot"),
                archived: false,
            })
        })
        .chain(groups.into_iter().filter_map(|group| {
            Some(ScopeInfo {
                scope: MemoryScope::Group { id: group.id? },
                name: display_title(&group.name, "群聊"),
                archived: group.archived,
            })
        }))
        .map(|scope| (scope.scope.key(), scope))
        .collect())
}

fn display_title(source: &str, fallback: &str) -> String {
    if source.trim().is_empty() || crate::handoff_privacy::contains_secret(source) {
        return fallback.to_owned();
    }
    source
        .trim()
        .lines()
        .next()
        .unwrap_or(fallback)
        .chars()
        .take(140)
        .collect()
}

impl ScopeInfo {
    fn entry(
        &self,
        id: String,
        kind: Kind,
        state: &str,
        title: String,
        at: Option<i64>,
        window: Window,
    ) -> Entry {
        Entry {
            id,
            kind,
            state: state.to_owned(),
            scope: self.scope,
            scope_name: self.name.clone(),
            title,
            at,
            new_in_window: window.includes(at),
            count: None,
            in_window_count: None,
            message_id: None,
            task_id: None,
            routine_id: None,
            github_write_id: None,
        }
    }
}

#[derive(Default)]
struct Summary {
    sections: BTreeMap<Kind, (u64, u64, Vec<Entry>)>,
}

impl Summary {
    fn add(&mut self, entry: Entry) {
        let (total, in_window, visible) = self.sections.entry(entry.kind).or_default();
        *total += entry.count.unwrap_or(1);
        *in_window += entry
            .in_window_count
            .unwrap_or(u64::from(entry.new_in_window));
        visible.push(entry);
        visible.sort_by_key(|item| {
            (
                std::cmp::Reverse(item.state == "blocked"),
                std::cmp::Reverse(item.new_in_window),
                std::cmp::Reverse(item.at),
            )
        });
        visible.truncate(MAX_ENTRIES_PER_KIND);
    }

    fn report(mut self, window: Window, now: i64, scheduled_at: Option<i64>) -> BotReport {
        let (mut counts, mut entries) = (Vec::new(), Vec::new());
        for kind in KINDS {
            let (total, in_window, mut visible) = self.sections.remove(&kind).unwrap_or_default();
            counts.push(Count {
                kind,
                total,
                in_window,
            });
            entries.append(&mut visible);
        }
        BotReport {
            date: date_key(window.date),
            from_at: window.from_at,
            to_at: window.to_at,
            generated_at: now,
            read_at: None,
            scheduled_at,
            counts,
            entries,
        }
    }
}

fn read_runs(
    db: &Connection,
    manager: &RoundtableManager,
    scopes: &HashMap<String, ScopeInfo>,
    window: Window,
    summary: &mut Summary,
) -> Result<()> {
    let mut receipts = manager.bot_round_reader();
    let mut resume_cards = ResumeCards {
        db,
        by_scope: HashMap::new(),
    };
    let newest: i64 = db.query_row(
        "SELECT COALESCE(MAX(rowid),0) FROM bot_messages",
        [],
        |row| row.get(0),
    )?;
    let mut query = db.prepare(
        "SELECT rowid,scope,payload FROM bot_messages
         WHERE rowid>?1 AND rowid<=?2 ORDER BY rowid LIMIT 64",
    )?;
    let mut cursor = 0_i64;
    while cursor < newest {
        // Release the SQLite read cursor before looking up potentially large
        // roundtable receipts. A report does not need to block live Bot writes.
        let page = query
            .query_map(params![cursor, newest], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let Some((last, _, _)) = page.last() else {
            break;
        };
        cursor = *last;
        for (_, key, payload) in page {
            let Some(scope) = scopes.get(&key) else {
                continue;
            };
            let message: BotMessage = serde_json::from_str(&payload)?;
            read_message_runs(
                &mut receipts,
                &mut resume_cards,
                scope,
                &message,
                window,
                summary,
            )?;
        }
    }
    Ok(())
}

struct ResumeCards<'a> {
    db: &'a Connection,
    by_scope: HashMap<String, HashSet<Uuid>>,
}

impl ResumeCards<'_> {
    fn waiting(&mut self, scope: MemoryScope, run: Uuid) -> Result<bool> {
        let waiting = match self.by_scope.entry(scope.key()) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                let waiting = super::conversation_actions::by_scope(self.db, scope)?
                    .into_iter()
                    .filter_map(|(id, actions)| {
                        actions
                            .iter()
                            .any(|action| action.awaiting_resume())
                            .then_some(id)
                    })
                    .collect();
                entry.insert(waiting)
            }
        };
        Ok(waiting.contains(&run))
    }
}

fn read_message_runs(
    receipts: &mut crate::roundtable::BotRoundReader<'_>,
    resume_cards: &mut ResumeCards<'_>,
    scope: &ScopeInfo,
    message: &BotMessage,
    window: Window,
    summary: &mut Summary,
) -> Result<()> {
    // Quiet messages are only hidden after all receipts are available. Keep
    // fetched receipts for the normal report pass when one remains visible.
    let quiet_receipts = if message.quiet
        && message
            .runs
            .iter()
            .all(|run| run.dispatched && !run.cancelled && run.error.is_none())
    {
        let rounds = message
            .runs
            .iter()
            .map(|run| receipts.snapshot(&run.thread_id, &run.id.to_string()))
            .collect::<Result<Vec<_>>>()?;
        if super::search::quiet_message_hidden(
            message,
            message.runs.iter().zip(rounds.iter().map(Option::as_ref)),
        ) {
            let mut pending_action = false;
            for run in &message.runs {
                if resume_cards.waiting(scope.scope, run.id)? {
                    pending_action = true;
                    break;
                }
            }
            if !pending_action {
                return Ok(());
            }
        }
        Some(rounds)
    } else {
        None
    };
    let replaced: HashSet<_> = message
        .runs
        .iter()
        .filter_map(|run| run.supersedes)
        .collect();
    for (index, run) in message.runs.iter().enumerate() {
        if run.cancelled {
            continue;
        }
        let superseded = replaced.contains(&run.id);
        let active = !scope.archived && !superseded;
        if !run.dispatched && run.error.is_none() {
            continue;
        }
        let round_fallback;
        let round = match &quiet_receipts {
            Some(rounds) => rounds[index].as_ref(),
            None => {
                round_fallback = receipts.snapshot(&run.thread_id, &run.id.to_string())?;
                round_fallback.as_ref()
            }
        };
        let step_list = round
            .and_then(|round| round["steps"].as_array())
            .map(Vec::as_slice)
            .unwrap_or_default();
        let status = round.and_then(|round| round["status"].as_str());
        let at = step_list
            .iter()
            .filter_map(|step| step["finishedAt"].as_i64())
            .max();
        let title = || {
            display_title(
                run.instruction.as_deref().unwrap_or(&message.text),
                "Bot 会话",
            )
        };
        let approvals = step_list
            .iter()
            .map(|step| &step["pendingApproval"])
            .filter_map(|approval| Some((approval["id"].as_str()?, approval)));
        let mut approvals = approvals.peekable();
        if run.error.is_none() && approvals.peek().is_some() {
            if active {
                for (id, approval) in approvals {
                    let needs_answer = approval["questions"]
                        .as_array()
                        .is_some_and(|questions| !questions.is_empty());
                    let state = if needs_answer {
                        "waitingAnswer"
                    } else {
                        "waitingApproval"
                    };
                    // A request has no recorded request timestamp. It is current,
                    // but we cannot attribute it to the reporting interval.
                    let mut entry = scope.entry(
                        format!("approval:{}:{id}", run.id),
                        Kind::Attention,
                        state,
                        title(),
                        None,
                        window,
                    );
                    entry.message_id = Some(message.id);
                    summary.add(entry);
                }
            }
            continue;
        }
        if run.plan_only {
            continue;
        }
        if run.error.is_none()
            && status == Some("completed")
            && (active || window.includes(at))
            && resume_cards.waiting(scope.scope, run.id)?
        {
            if active {
                // The reply completed but the workflow still waits for the
                // user. Action cards do not record their creation time.
                let mut entry = scope.entry(
                    format!("resume:{}", run.id),
                    Kind::Attention,
                    "waiting_action",
                    title(),
                    None,
                    window,
                );
                entry.message_id = Some(message.id);
                summary.add(entry);
            }
            continue;
        }
        let state = if run.error.is_some() {
            Some("failed")
        } else if run.dispatched && round.is_none() && active {
            Some("receiptUnknown")
        } else {
            status
        };
        let kind = match state {
            Some("completed") if !superseded && window.includes(at) => Kind::Completed,
            Some("failed" | "interrupted" | "receiptUnknown") if window.includes(at) || active => {
                Kind::Problem
            }
            _ => continue,
        };
        let mut entry = scope.entry(
            format!("run:{}", run.id),
            kind,
            state.unwrap(),
            title(),
            at,
            window,
        );
        entry.message_id = Some(message.id);
        summary.add(entry);
    }
    Ok(())
}

fn read_group_tasks(
    db: &Connection,
    manager: &RoundtableManager,
    scopes: &HashMap<String, ScopeInfo>,
    window: Window,
    now: i64,
    summary: &mut Summary,
) -> Result<()> {
    let mut query =
        db.prepare("SELECT DISTINCT group_id FROM bot_group_tasks ORDER BY group_id")?;
    let group_ids = query
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in group_ids {
        let id = Uuid::parse_str(&id)?;
        let Some(scope) = scopes.get(&MemoryScope::Group { id }.key()) else {
            continue;
        };
        if scope.archived {
            continue;
        }
        for task in super::tasks::report_tasks(db, id, manager, now)? {
            if matches!(task.state, "completed" | "cancelled") {
                continue;
            }
            let mut entry = scope.entry(
                format!("task:{}", task.id),
                Kind::GroupTask,
                task.state,
                display_title(&task.title, "群任务"),
                task.finished_at.or(Some(task.updated_at)),
                window,
            );
            entry.new_in_window = window.includes(Some(task.created_at));
            entry.task_id = Some(task.id);
            entry.message_id = task.message_id;
            summary.add(entry);
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GithubApproval {
    id: Uuid,
    scope: MemoryScope,
    phase: String,
    created_at: i64,
}

fn read_github_approvals(
    db: &Connection,
    scopes: &HashMap<String, ScopeInfo>,
    window: Window,
    summary: &mut Summary,
) -> Result<()> {
    let requests: Vec<GithubApproval> = list_json(db, "SELECT payload FROM bot_github_approvals
         WHERE json_extract(payload,'$.phase') IN ('pending','sending','unconfirmed') ORDER BY rowid", [])?;
    for request in requests {
        let Some(scope) = scopes.get(&request.scope.key()) else {
            continue;
        };
        if scope.archived {
            continue;
        }
        let (state, title) = match request.phase.as_str() {
            "pending" => ("githubApproval", "GitHub 写入待审批"),
            "sending" => ("githubSending", "GitHub 写入正在提交"),
            _ => ("githubUnconfirmed", "GitHub 写入结果待核实"),
        };
        let mut entry = scope.entry(
            format!("github:{}", request.id),
            Kind::Attention,
            state,
            title.into(),
            Some(request.created_at),
            window,
        );
        entry.github_write_id = Some(request.id);
        summary.add(entry);
    }
    Ok(())
}

// This is the persisted format of the missed schedules. Counting an interval
// uses arithmetic so long idle periods do not create millions of timestamps.
#[derive(Deserialize)]
enum MissedSlots {
    Interval { first: i64, step: i64, count: i64 },
    Calendar(Vec<i64>),
}

impl MissedSlots {
    fn count(&self) -> Result<u64> {
        match self {
            Self::Interval { count, .. } => Ok(u64::try_from(*count)?),
            Self::Calendar(at) => Ok(at.len() as u64),
        }
    }

    fn in_window(&self, window: Window) -> Result<u64> {
        let through = |bound: i64| match self {
            Self::Interval { first, step, count } => {
                ensure!(*step > 0 && *count > 0, "漏跑计划区间无效");
                if bound < *first {
                    return Ok(0);
                }
                let count_at = (i128::from(bound) - i128::from(*first)) / i128::from(*step) + 1;
                Ok(count_at.min(i128::from(*count)) as u64)
            }
            Self::Calendar(at) => Ok(at.partition_point(|value| *value <= bound) as u64),
        };
        Ok(through(window.to_at)? - through(window.from_at)?)
    }
}

fn read_routines(
    db: &Connection,
    scopes: &HashMap<String, ScopeInfo>,
    window: Window,
    summary: &mut Summary,
) -> Result<()> {
    let mut query = db.prepare(
        "SELECT r.scope,r.id, json_extract(r.payload,'$.name'), j.key,
                json_extract(j.value,'$.at'), json_extract(j.value,'$.messageId'),
                json_extract(j.value,'$.error')
         FROM bot_routines r, json_each(r.payload,'$.recent') j
         WHERE json_extract(j.value,'$.error') IS NOT NULL
         ORDER BY r.scope,r.id,j.key",
    )?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let key: String = row.get(0)?;
        let Some(scope) = scopes.get(&key) else {
            continue;
        };
        let id: String = row.get(1)?;
        let name: String = row.get(2)?;
        let index: i64 = row.get(3)?;
        let at: Option<i64> = row.get(4)?;
        if !window.includes(at) && (scope.archived || index != 0) {
            continue;
        }
        let mut entry = scope.entry(
            format!("routine:{id}:failure:{index}"),
            Kind::Problem,
            "routineFailed",
            display_title(&name, "定时任务"),
            at,
            window,
        );
        entry.message_id = row
            .get::<_, Option<String>>(5)?
            .as_deref()
            .map(Uuid::parse_str)
            .transpose()?;
        entry.routine_id = Some(Uuid::parse_str(&id)?);
        summary.add(entry);
    }
    let mut query = db.prepare(
        "SELECT r.scope,r.id,json_extract(r.payload,'$.name')
         FROM bot_routines r JOIN bot_lark_replies l
           ON l.scope=r.scope AND l.id=json_extract(r.payload,'$.feishuNotice')
         WHERE l.phase='failed'",
    )?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let key: String = row.get(0)?;
        let Some(scope) = scopes.get(&key) else {
            continue;
        };
        if scope.archived {
            continue;
        }
        let id: String = row.get(1)?;
        let name: String = row.get(2)?;
        let mut entry = scope.entry(
            format!("routine:{id}:delivery"),
            Kind::Attention,
            "deliveryUnknown",
            display_title(&name, "飞书提醒"),
            None,
            window,
        );
        entry.routine_id = Some(Uuid::parse_str(&id)?);
        summary.add(entry);
    }
    Ok(())
}

fn read_missed(
    db: &Connection,
    scopes: &HashMap<String, ScopeInfo>,
    window: Window,
    summary: &mut Summary,
) -> Result<()> {
    let mut query = db.prepare(
        "SELECT b.scope,b.routine_id,b.id,b.pending,b.last_at,b.slots,b.ignored_at,
                json_extract(r.payload,'$.name')
         FROM bot_routine_miss_batches b
         JOIN bot_routines r ON r.scope=b.scope AND r.id=b.routine_id
         WHERE b.pending>0 OR b.ignored_at>?1 OR EXISTS (
           SELECT 1 FROM bot_routine_miss_actions a WHERE a.scope=b.scope
           AND a.routine_id=b.routine_id AND a.batch_id=b.id AND json_extract(a.payload,'$.resolvedAt')>?1
         ) ORDER BY b.last_at DESC",
    )?;
    let mut rows = query.query([window.from_at])?;
    while let Some(row) = rows.next()? {
        let key: String = row.get(0)?;
        let Some(scope) = scopes.get(&key) else {
            continue;
        };
        let routine: String = row.get(1)?;
        let batch: String = row.get(2)?;
        let pending = u64::try_from(row.get::<_, i64>(3)?)?;
        let last_at: i64 = row.get(4)?;
        let slots: MissedSlots = serde_json::from_str(row.get_ref(5)?.as_str()?)?;
        let ignored_at: Option<i64> = row.get(6)?;
        let name: String = row.get(7)?;
        let routine_id = Uuid::parse_str(&routine)?;
        let (all_actions, acted_on_in_window, replayed, failed): (i64, i64, i64, i64) = db.query_row(
            "SELECT COUNT(*),
                COUNT(CASE WHEN scheduled_at>?4 AND scheduled_at<=?5 THEN 1 END),
                COUNT(CASE WHEN json_extract(payload,'$.resolvedAt')>?4 AND json_extract(payload,'$.resolvedAt')<=?5
                          AND json_extract(payload,'$.status')='dispatched' THEN 1 END),
                COUNT(CASE WHEN json_extract(payload,'$.resolvedAt')>?4 AND json_extract(payload,'$.resolvedAt')<=?5
                          AND json_extract(payload,'$.status')='failed' THEN 1 END)
             FROM bot_routine_miss_actions WHERE scope=?1 AND routine_id=?2 AND batch_id=?3",
            params![key, routine, batch, window.from_at, window.to_at],
            |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
        )?;
        let mut add = |state: &str, count: u64, in_window: u64, at: Option<i64>| {
            if count == 0 {
                return;
            }
            let mut entry = scope.entry(
                format!("missed:{batch}:{state}"),
                Kind::MissedRoutine,
                state,
                display_title(&name, "定时任务"),
                at,
                window,
            );
            entry.new_in_window = in_window > 0;
            entry.count = Some(count);
            entry.in_window_count = Some(in_window);
            entry.routine_id = Some(routine_id);
            summary.add(entry);
        };
        if !scope.archived {
            let projected = slots
                .in_window(window)?
                .saturating_sub(u64::try_from(acted_on_in_window)?);
            add(
                "missedPending",
                pending,
                projected.min(pending),
                Some(last_at),
            );
        }
        if window.includes(ignored_at) {
            let ignored = slots.count()?.saturating_sub(u64::try_from(all_actions)?);
            add("missedIgnored", ignored, ignored, ignored_at);
        }
        add(
            "missedReplayed",
            u64::try_from(replayed)?,
            u64::try_from(replayed)?,
            None,
        );
        add(
            "missedReplayFailed",
            u64::try_from(failed)?,
            u64::try_from(failed)?,
            None,
        );
    }
    Ok(())
}

fn build_report(
    db: &Connection,
    manager: &RoundtableManager,
    window: Window,
    now: i64,
    scheduled_at: Option<i64>,
) -> Result<BotReport> {
    let known_scopes = scopes(db)?;
    let mut summary = Summary::default();
    read_runs(db, manager, &known_scopes, window, &mut summary)?;
    read_group_tasks(db, manager, &known_scopes, window, now, &mut summary)?;
    read_github_approvals(db, &known_scopes, window, &mut summary)?;
    read_routines(db, &known_scopes, window, &mut summary)?;
    read_missed(db, &known_scopes, window, &mut summary)?;
    Ok(summary.report(window, now, scheduled_at))
}

type StoredReport = (String, Option<i64>, Option<i64>);

fn stored_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<StoredReport> {
    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
}

fn unpack((body, read_at, scheduled_at): StoredReport) -> Result<BotReport> {
    let mut report: BotReport = serde_json::from_str(&body)?;
    report.read_at = read_at;
    report.scheduled_at = scheduled_at;
    Ok(report)
}

fn read_report(db: &Connection, date: &str) -> Result<Option<BotReport>> {
    db.query_row(
        "SELECT payload,read_at,scheduled_at FROM bot_reports WHERE date=?1",
        [date],
        stored_row,
    )
    .optional()?
    .map(unpack)
    .transpose()
}

fn save_report(
    db: &Connection,
    previous: Option<BotReport>,
    mut report: BotReport,
) -> Result<BotReport> {
    if let Some(previous) = previous {
        if previous.generated_at > report.generated_at {
            return Ok(previous);
        }
        report.scheduled_at = report.scheduled_at.or(previous.scheduled_at);
        if previous.counts == report.counts && previous.entries == report.entries {
            report.read_at = previous.read_at;
        } else if report.generated_at == previous.generated_at {
            report.generated_at = report.generated_at.saturating_add(1);
        }
    }
    db.execute(
        "INSERT INTO bot_reports (date,scheduled_at,generated_at,read_at,payload)
         VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(date) DO UPDATE SET scheduled_at=excluded.scheduled_at, generated_at=excluded.generated_at,
             read_at=excluded.read_at, payload=excluded.payload",
        params![report.date, report.scheduled_at, report.generated_at, report.read_at, serde_json::to_string(&report)?],
    )?;
    Ok(report)
}

fn has_scheduled_report(db: &Connection, date: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM bot_reports WHERE date=?1 AND scheduled_at IS NOT NULL)",
        [date],
        |row| row.get(0),
    )?)
}

pub(super) fn tick(db: &mut Connection, manager: &RoundtableManager) -> Result<()> {
    tick_at(db, manager, &Local, chrono::Utc::now().timestamp_millis())
}

fn tick_at<T: TimeZone>(
    db: &mut Connection,
    manager: &RoundtableManager,
    zone: &T,
    now: i64,
) -> Result<()> {
    let settings = schedule(db)?;
    let Some(planned) = scheduled_window(zone, now, settings) else {
        return Ok(());
    };
    let Ok(_guard) = REPORT_BUILD.try_lock() else {
        return Ok(());
    };
    let date = date_key(planned.date);
    if has_scheduled_report(db, &date)? {
        return Ok(());
    }
    let previous = read_report(db, &date)?;
    let window = planned.retain_previous(previous.as_ref());
    let report = build_report(db, manager, window, now, Some(planned.to_at))?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if schedule(&tx)? != settings || has_scheduled_report(&tx, &date)? {
        return Ok(());
    }
    let previous = read_report(&tx, &date)?;
    // If another process extended the day's manual report while we read, the
    // next tick rebuilds against its latest bounds.
    if planned.retain_previous(previous.as_ref()) != window {
        return Ok(());
    }
    save_report(&tx, previous, report)?;
    tx.commit()?;
    Ok(())
}

fn generate_report<T: TimeZone>(
    db: &mut Connection,
    manager: &RoundtableManager,
    zone: &T,
    now: i64,
) -> Result<BotReport> {
    let _guard = REPORT_BUILD
        .lock()
        .map_err(|_| anyhow::anyhow!("日报暂不可用"))?;
    let date = zone
        .timestamp_millis_opt(now)
        .single()
        .context("日报时间无效")?
        .date_naive();
    let previous = read_report(db, &date_key(date))?;
    let from_at = if let Some(previous) = previous {
        previous.from_at
    } else {
        time_on(zone, date, 0, 0)
            .context("无法计算本地日界")?
            .saturating_sub(1)
    };
    let window = Window {
        date,
        from_at: from_at.min(now),
        to_at: now,
    };
    let report = build_report(db, manager, window, now, None)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let previous = read_report(&tx, &report.date)?;
    let saved = save_report(&tx, previous, report)?;
    tx.commit()?;
    Ok(saved)
}

fn list_reports(
    db: &Connection,
    before_date: Option<&str>,
    limit: Option<u32>,
) -> Result<ReportList> {
    if let Some(before) = before_date {
        valid_date(before)?;
    }
    let limit = limit.unwrap_or(14).clamp(1, MAX_REPORTS_PAGE);
    let mut query = db.prepare(
        "SELECT payload,read_at,scheduled_at FROM bot_reports
         WHERE date < COALESCE(?1, '9999-12-31') ORDER BY date DESC LIMIT ?2",
    )?;
    let rows = query.query_map(params![before_date, limit + 1], stored_row)?;
    let mut reports = rows.map(|row| unpack(row?)).collect::<Result<Vec<_>>>()?;
    let has_more = reports.len() > limit as usize;
    reports.truncate(limit as usize);
    let unread_count = db.query_row(
        "SELECT COUNT(*) FROM bot_reports WHERE read_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    Ok(ReportList {
        reports,
        unread_count,
        has_more,
    })
}

fn mark_read(
    db: &mut Connection,
    date: &str,
    generated_at: Option<i64>,
    now: i64,
) -> Result<BotReport> {
    valid_date(date)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute(
        "UPDATE bot_reports SET read_at=?2 WHERE date=?1 AND read_at IS NULL
         AND (?3 IS NULL OR generated_at=?3)",
        params![date, now, generated_at],
    )?;
    let report = read_report(&tx, date)?.context("找不到日报")?;
    tx.commit()?;
    Ok(report)
}

#[tauri::command]
pub(crate) async fn get_bot_report_settings(
    store: State<'_, BotStore>,
) -> Result<ReportSettings, String> {
    let path = store.path.clone();
    crate::blocking_command(move || {
        let db = BotStore::new(path).connect().map_err(crate::to_err)?;
        schedule(&db)
            .map(|state| state.settings)
            .map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn save_bot_report_settings(
    store: State<'_, BotStore>,
    settings: ReportSettings,
) -> Result<ReportSettings, String> {
    let path = store.path.clone();
    crate::blocking_command(move || {
        let mut db = BotStore::new(path).connect().map_err(crate::to_err)?;
        save_settings(&mut db, settings, chrono::Utc::now().timestamp_millis())
            .map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_bot_reports(
    store: State<'_, BotStore>,
    before_date: Option<String>,
    limit: Option<u32>,
) -> Result<ReportList, String> {
    let path = store.path.clone();
    crate::blocking_command(move || {
        let db = BotStore::new(path).connect().map_err(crate::to_err)?;
        list_reports(&db, before_date.as_deref(), limit).map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn generate_bot_report(
    store: State<'_, BotStore>,
    state: State<'_, RoundtableState>,
) -> Result<BotReport, String> {
    let path = store.path.clone();
    let manager = state.manager()?.clone();
    crate::blocking_command(move || {
        let mut db = BotStore::new(path).connect().map_err(crate::to_err)?;
        generate_report(
            &mut db,
            &manager,
            &Local,
            chrono::Utc::now().timestamp_millis(),
        )
        .map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn mark_bot_report_read(
    store: State<'_, BotStore>,
    date: String,
    generated_at: Option<i64>,
) -> Result<BotReport, String> {
    let path = store.path.clone();
    crate::blocking_command(move || {
        let mut db = BotStore::new(path).connect().map_err(crate::to_err)?;
        mark_read(
            &mut db,
            &date,
            generated_at,
            chrono::Utc::now().timestamp_millis(),
        )
        .map_err(crate::to_err)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Arc;

    fn at(day: u32, hour: u32, minute: u32) -> i64 {
        chrono::Utc
            .with_ymd_and_hms(2026, 12, day, hour, minute, 0)
            .single()
            .unwrap()
            .timestamp_millis()
    }

    fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db
    }

    #[test]
    fn only_latest_eligible_day_builds_and_disabled_default_never_builds() {
        let utc = chrono::Utc;
        let now = at(12, 7, 30);
        assert!(scheduled_window(&utc, now, Schedule::default()).is_none());
        let mut active = Schedule {
            settings: ReportSettings {
                enabled: true,
                hour: 8,
                minute: 0,
            },
            eligible_from: at(6, 12, 0),
        };
        let recent = scheduled_window(&utc, now, active).unwrap();
        assert_eq!(date_key(recent.date), "2026-12-11");
        assert_eq!((recent.from_at, recent.to_at), (at(10, 8, 0), at(11, 8, 0)));
        active.eligible_from = at(11, 8, 1);
        assert!(scheduled_window(&utc, now, active).is_none());
        let first = scheduled_window(&utc, at(12, 8, 0), active).unwrap();
        assert_eq!(first.from_at, active.eligible_from);
        assert_eq!(first.to_at, at(12, 8, 0));
    }

    #[test]
    fn report_date_uses_device_local_day() {
        let zone = chrono::FixedOffset::east_opt(8 * 3600).unwrap();
        let now = at(11, 23, 59);
        let active = Schedule {
            settings: ReportSettings {
                enabled: true,
                hour: 7,
                minute: 30,
            },
            eligible_from: at(7, 0, 0),
        };
        let first = scheduled_window(&zone, now, active).unwrap();
        assert_eq!(date_key(first.date), "2026-12-12");
        assert_eq!(first.to_at, at(11, 23, 30));
    }

    #[test]
    fn manual_and_automatic_report_share_date_and_only_changed_content_becomes_unread() {
        let mut db = database();
        let date = valid_date("2026-12-12").unwrap();
        let range = Window {
            date,
            from_at: at(11, 8, 0),
            to_at: at(12, 8, 0),
        };
        let manual = Summary::default().report(range, at(12, 7, 50), None);
        save_report(&db, None, manual).unwrap();
        assert!(!has_scheduled_report(&db, "2026-12-12").unwrap());
        mark_read(&mut db, "2026-12-12", Some(at(12, 7, 50)), at(12, 7, 55)).unwrap();
        let old = read_report(&db, "2026-12-12").unwrap();
        let same = Summary::default().report(range, at(12, 8, 0), Some(range.to_at));
        let report = save_report(&db, old, same).unwrap();
        assert_eq!(report.read_at, Some(at(12, 7, 55)));
        assert!(has_scheduled_report(&db, "2026-12-12").unwrap());
        let mut changed = report.clone();
        changed.generated_at = at(12, 9, 0);
        changed.counts[0].in_window = 1;
        changed.counts[0].total = 1;
        changed.scheduled_at = None;
        changed.read_at = None;
        save_report(&db, Some(report), changed).unwrap();
        let stale = mark_read(&mut db, "2026-12-12", Some(at(12, 8, 0)), at(12, 9, 30)).unwrap();
        assert!(stale.read_at.is_none());
        let list = list_reports(&db, None, None).unwrap();
        assert_eq!(list.reports.len(), 1);
        assert_eq!(list.reports[0].scheduled_at, Some(range.to_at));
        assert_eq!(list.unread_count, 1);
        mark_read(&mut db, "2026-12-12", Some(at(12, 9, 0)), at(12, 9, 30)).unwrap();
        assert_eq!(list_reports(&db, None, None).unwrap().unread_count, 0);
    }

    #[test]
    fn retention_and_window_counts_are_independent() {
        let scope = ScopeInfo {
            scope: MemoryScope::Bot { id: Uuid::new_v4() },
            name: "验证".into(),
            archived: false,
        };
        let day = valid_date("2026-12-12").unwrap();
        let window = Window {
            date: day,
            from_at: 10,
            to_at: 100,
        };
        let mut summary = Summary::default();
        for time in 1..=50 {
            summary.add(scope.entry(
                time.to_string(),
                Kind::Attention,
                "waitingApproval",
                "示例".into(),
                Some(time),
                window,
            ));
        }
        let report = summary.report(window, 100, None);
        let counts = report
            .counts
            .iter()
            .find(|count| count.kind == Kind::Attention)
            .unwrap();
        assert_eq!((counts.total, counts.in_window), (50, 40));
        assert_eq!(report.entries.len(), MAX_ENTRIES_PER_KIND);
        assert!(report.entries.iter().all(|entry| entry.new_in_window));
        let slots = MissedSlots::Interval {
            first: 1,
            step: 9,
            count: 1_000_000,
        };
        assert_eq!(slots.in_window(window).unwrap(), 10);
        assert_eq!(slots.count().unwrap(), 1_000_000);
    }

    #[test]
    fn reporter_only_reads_local_records_and_keeps_open_tasks_outside_interval_visible() {
        let directory = tempfile::tempdir().unwrap();
        let store = BotStore::new(directory.path().join("bots.db"));
        let mut profile = templates().remove(0);
        profile.directory = Some(directory.path().to_path_buf());
        let scope = MemoryScope::Bot {
            id: store.save_profile(profile).unwrap().id.unwrap(),
        };
        let db = store.connect().unwrap();
        let approval =
            json!({ "id": Uuid::new_v4(), "scope": scope, "phase": "pending", "createdAt": 10 });
        db.execute(
            "INSERT INTO bot_github_approvals(scope,id,payload) VALUES(?1,?2,?3)",
            params![scope.key(), approval["id"].as_str(), approval.to_string()],
        )
        .unwrap();
        let manager = RoundtableManager::with_runner(
            &directory.path().join("roundtable.db"),
            Arc::new(|_, _, _, _, _, _| panic!("日报不会启动 Agent")),
        )
        .unwrap();
        let window = Window {
            date: valid_date("2026-12-12").unwrap(),
            from_at: 15,
            to_at: 100,
        };
        let report = build_report(&db, &manager, window, 100, None).unwrap();
        assert_eq!(report.entries.len(), 1);
        assert_eq!(report.entries[0].scope, scope);
        assert_eq!(report.entries[0].state, "githubApproval");
        assert!(!report.entries[0].new_in_window);
        assert!(report.entries[0].github_write_id.is_some());
        assert!(BotStore::messages(&db, scope).unwrap().is_empty());
    }

    #[test]
    fn missing_receipt_in_second_page_keeps_its_scope_and_origin() {
        let directory = tempfile::tempdir().unwrap();
        let store = BotStore::new(directory.path().join("bots.db"));
        let mut profile = templates().remove(0);
        profile.directory = Some(directory.path().to_path_buf());
        let bot_id = store.save_profile(profile).unwrap().id.unwrap();
        let scope = MemoryScope::Bot { id: bot_id };
        let mut db = store.connect().unwrap();
        let tx = db.transaction().unwrap();
        let missing_message = Uuid::new_v4();
        for index in 0..65 {
            let last = index == 64;
            let id = if last {
                missing_message
            } else {
                Uuid::new_v4()
            };
            let runs = if last {
                json!([{"id": Uuid::new_v4(), "botId": bot_id, "botName": "验证 Bot",
                        "threadId": "missing", "dispatched": true}])
            } else {
                json!([])
            };
            let payload = json!({
                "id": id, "text": "确认交接回执", "createdAt": 5, "directory": directory.path(), "runs": runs,
            });
            tx.execute(
                "INSERT INTO bot_messages(scope,id,payload) VALUES(?1,?2,?3)",
                params![scope.key(), id.to_string(), payload.to_string()],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        let manager = RoundtableManager::with_runner(
            &directory.path().join("roundtable.db"),
            Arc::new(|_, _, _, _, _, _| panic!("日报不会启动 Agent")),
        )
        .unwrap();
        let window = Window {
            date: valid_date("2026-12-12").unwrap(),
            from_at: 15,
            to_at: 100,
        };
        let report = build_report(&db, &manager, window, 100, None).unwrap();
        assert_eq!(report.entries.len(), 1);
        let entry = &report.entries[0];
        assert_eq!(entry.scope, scope);
        assert_eq!(entry.message_id, Some(missing_message));
        assert_eq!(entry.state, "receiptUnknown");
        assert!(!entry.new_in_window);
        assert_eq!(BotStore::messages(&db, scope).unwrap().len(), 65);
    }

    #[test]
    fn automatic_refresh_keeps_late_manual_results_and_includes_previous_day() {
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let mut profile = templates().remove(0);
        profile.directory = Some(root.path().to_path_buf());
        let scope = MemoryScope::Bot {
            id: store.save_profile(profile).unwrap().id.unwrap(),
        };
        let mut db = store.connect().unwrap();
        save_settings(
            &mut db,
            ReportSettings {
                enabled: true,
                hour: 18,
                minute: 0,
            },
            at(10, 0, 0),
        )
        .unwrap();
        let before_midnight = Uuid::new_v4();
        let after_schedule = Uuid::new_v4();
        for (id, time) in [
            (before_midnight, at(11, 23, 50)),
            (after_schedule, at(12, 18, 0) + 20_000),
        ] {
            let payload =
                json!({ "name": "日报窗口测试", "recent": [{"at": time, "error": "模拟失败"}] })
                    .to_string();
            db.execute(
                "INSERT INTO bot_routines(scope,id,payload) VALUES(?1,?2,?3)",
                params![scope.key(), id.to_string(), payload],
            )
            .unwrap();
        }
        let manager = RoundtableManager::with_runner(
            &root.path().join("chat.db"),
            Arc::new(|_, _, _, _, _, _| panic!("日报不会启动 Agent")),
        )
        .unwrap();
        let manual = generate_report(&mut db, &manager, &chrono::Utc, at(12, 18, 1)).unwrap();
        assert_eq!(
            manual
                .entries
                .iter()
                .filter(|entry| entry.new_in_window)
                .count(),
            1
        );
        tick_at(&mut db, &manager, &chrono::Utc, at(12, 18, 2)).unwrap();
        let result = list_reports(&db, None, None).unwrap();
        assert_eq!(result.reports.len(), 1);
        let saved = &result.reports[0];
        assert_eq!(saved.scheduled_at, Some(at(12, 18, 0)));
        assert_eq!(saved.from_at, at(11, 18, 0));
        assert_eq!(saved.to_at, at(12, 18, 1));
        let included: HashSet<_> = saved
            .entries
            .iter()
            .filter(|entry| entry.new_in_window)
            .filter_map(|entry| entry.routine_id)
            .collect();
        assert_eq!(included, HashSet::from([before_midnight, after_schedule]));
    }

    #[test]
    fn silent_completion_has_no_report_link_but_a_missing_receipt_remains_visible() {
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let mut profile = templates().remove(0);
        profile.directory = Some(root.path().to_path_buf());
        let bot = store.save_profile(profile).unwrap().id.unwrap();
        let scope = MemoryScope::Bot { id: bot };
        let manager = RoundtableManager::with_runner(
            &root.path().join("chat.db"),
            Arc::new(|_, _, _, _, _, _| {
                Ok(crate::roundtable_runtime::TurnOutput {
                    text: "[[no-update]]".into(),
                    native_session_id: None,
                    checks: Vec::new(),
                    permissions_limited: false,
                    usage: None,
                })
            }),
        )
        .unwrap();
        let sessions = SessionManager::open_at(
            root.path().join("sessions.json"),
            root.path().join("events"),
        )
        .unwrap();
        let hidden = Uuid::new_v4();
        store
            .send(BotMessageInput {
                id: hidden,
                scope,
                text: "查看发布状态".into(),
                recipients: Vec::new(),
                reply_to: None,
                skill: None,
                attachments: Vec::new(),
                parallel: false,
                report_back: false,
            })
            .unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        let finished_at = loop {
            let views = store.conversations(scope, &manager, &sessions).unwrap();
            if let Some(round) = views[0].runs[0]
                .round
                .as_ref()
                .filter(|round| round["status"] == "completed")
            {
                break round["steps"][0]["finishedAt"].as_i64().unwrap();
            }
            assert!(std::time::Instant::now() < deadline, "等待模拟回复完成超时");
            std::thread::sleep(Duration::from_millis(20));
        };
        let db = store.connect().unwrap();
        db.execute(
            "UPDATE bot_messages SET payload=json_set(payload,'$.quiet',json('true')) WHERE scope=?1 AND id=?2",
            params![scope.key(), hidden.to_string()],
        ).unwrap();
        assert!(store
            .conversations(scope, &manager, &sessions)
            .unwrap()
            .is_empty());

        let missing = Uuid::new_v4();
        let fixture = json!({
            "id": missing, "text": "查看遗漏回执", "createdAt": finished_at, "directory": root.path(),
            "quiet": true, "runs": [{
                "id": Uuid::new_v4(), "botId": bot, "botName": "验证 Bot", "threadId": "missing",
                "dispatched": true
            }]
        });
        db.execute(
            "INSERT INTO bot_messages(scope,id,payload) VALUES(?1,?2,?3)",
            params![scope.key(), missing.to_string(), fixture.to_string()],
        )
        .unwrap();
        let window = Window {
            date: valid_date("2026-12-12").unwrap(),
            from_at: finished_at - 10,
            to_at: finished_at + 10,
        };
        let report = build_report(&db, &manager, window, finished_at + 10, None).unwrap();
        assert_eq!(report.entries.len(), 1);
        assert_eq!(report.entries[0].state, "receiptUnknown");
        assert_eq!(report.entries[0].message_id, Some(missing));
    }

    #[test]
    fn completed_private_reply_waits_for_pending_cards_in_the_matching_scope() {
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let mut profile = templates().remove(0);
        profile.directory = Some(root.path().to_path_buf());
        let bot = store.save_profile(profile.clone()).unwrap().id.unwrap();
        let scope = MemoryScope::Bot { id: bot };
        profile.name = "另一个 Bot".into();
        let other = MemoryScope::Bot {
            id: store.save_profile(profile).unwrap().id.unwrap(),
        };
        let manager = RoundtableManager::with_runner(
            &root.path().join("chat.db"),
            Arc::new(|_, _, _, _, _, _| {
                Ok(crate::roundtable_runtime::TurnOutput {
                    text: "等配置后继续".into(),
                    native_session_id: None,
                    checks: Vec::new(),
                    permissions_limited: false,
                    usage: None,
                })
            }),
        )
        .unwrap();
        let sessions = SessionManager::open_at(
            root.path().join("sessions.json"),
            root.path().join("events"),
        )
        .unwrap();
        let message_id = Uuid::new_v4();
        store
            .send(BotMessageInput {
                id: message_id,
                scope,
                text: "请核对飞书配置".into(),
                recipients: Vec::new(),
                reply_to: None,
                skill: None,
                attachments: Vec::new(),
                parallel: false,
                report_back: false,
            })
            .unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        let (run_id, source, finished_at) = loop {
            let views = store.conversations(scope, &manager, &sessions).unwrap();
            let view = &views[0].runs[0];
            if let Some(round) = view
                .round
                .as_ref()
                .filter(|round| round["status"] == "completed")
            {
                break (
                    view.run.id,
                    json!({
                        "threadId": view.run.thread_id, "roundId": round["id"], "stepId": round["steps"][0]["id"],
                    }),
                    round["steps"][0]["finishedAt"].as_i64().unwrap(),
                );
            }
            assert!(std::time::Instant::now() < deadline, "等待模拟回复完成超时");
            std::thread::sleep(Duration::from_millis(20));
        };
        let db = store.connect().unwrap();
        for (owner, key, phase, fields) in [
            (
                scope,
                "browser",
                "taken",
                json!({"kind":"browser", "reason":"请接管"}),
            ),
            (
                scope,
                "connector",
                "pending",
                json!({"kind":"connector", "connector":"feishu", "reason":"configure"}),
            ),
            (
                other,
                "browser",
                "pending",
                json!({"kind":"browser", "reason":"其他会话"}),
            ),
        ] {
            let id = Uuid::new_v4();
            let mut payload = json!({"id":id, "run":run_id, "source":source, "phase":phase});
            payload
                .as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            db.execute("INSERT INTO bot_conversation_actions(scope,id,run,key,payload) VALUES(?1,?2,?3,?4,?5)",
                       params![owner.key(),id.to_string(),run_id.to_string(),key,payload.to_string()]).unwrap();
        }
        let window = Window {
            date: valid_date("2026-12-12").unwrap(),
            from_at: finished_at - 10,
            to_at: finished_at + 10,
        };
        let pending = build_report(&db, &manager, window, finished_at, None).unwrap();
        assert_eq!(pending.entries.len(), 1);
        assert_eq!(pending.entries[0].kind, Kind::Attention);
        assert_eq!(pending.entries[0].state, "waiting_action");
        assert_eq!(pending.entries[0].scope, scope);
        assert_eq!(pending.entries[0].message_id, Some(message_id));
        assert!(!pending.entries[0].new_in_window);

        db.execute("UPDATE bot_conversation_actions SET payload=json_set(payload,'$.phase','completed') WHERE scope=?1",
                   [scope.key()]).unwrap();
        let completed = build_report(&db, &manager, window, finished_at, None).unwrap();
        assert_eq!(completed.entries.len(), 1);
        assert_eq!(completed.entries[0].kind, Kind::Completed);
        assert_eq!(completed.entries[0].message_id, Some(message_id));
        assert!(completed.entries[0].new_in_window);

        let continuation = json!({
            "id":Uuid::new_v4(), "botId":bot, "botName":"验证 Bot", "threadId":"continuation", "supersedes":run_id,
        });
        db.execute(
            "UPDATE bot_messages SET payload=json_insert(payload,'$.runs[#]',json(?3)) WHERE scope=?1 AND id=?2",
            params![scope.key(), message_id.to_string(), continuation.to_string()],
        ).unwrap();
        let resumed = build_report(&db, &manager, window, finished_at, None).unwrap();
        assert!(
            resumed.entries.is_empty(),
            "后续执行未结束时不能把上一段回复记成任务已完成"
        );
    }
}
