//! Ephemeral, per-invocation progress. Never part of an approval snapshot,
//! saved history, model prompt, or the final reply decoder.
use crate::collaboration::{now, redact};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

static INTERVAL: AtomicU64 = AtomicU64::new(10);
static STREAM: AtomicBool = AtomicBool::new(true);
// Public progress reports are intentionally separate from the short local
// process probe.  The default is three minutes and can be disabled per user.
static REPORT_INTERVAL: AtomicU64 = AtomicU64::new(180);

#[tauri::command]
pub fn monitor_config(interval: u64, stream: bool, report: Option<u64>) -> Result<(), String> {
    if !(1..=300).contains(&interval) {
        return Err("心跳间隔应为 1 至 300 秒".into());
    }
    if let Some(seconds) = report {
        if seconds != 0 && !(30..=1800).contains(&seconds) {
            return Err("成员主动汇报间隔应为 0 或 30 至 1800 秒".into());
        }
        REPORT_INTERVAL.store(seconds, Relaxed);
    }
    INTERVAL.store(interval, Relaxed);
    STREAM.store(stream, Relaxed);
    Ok(())
}
pub fn stream_enabled() -> bool {
    STREAM.load(Relaxed)
}
pub fn report_interval() -> Option<Duration> {
    match REPORT_INTERVAL.load(Relaxed) {
        0 => None,
        seconds => Some(Duration::from_secs(seconds)),
    }
}

/// Public progress for a single physical request. Never expose its input,
/// generated notes, receipt, or model deltas before validation.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Segment {
    Extract,
    Reduce,
    Merge,
    Reuse,
}

#[derive(Clone, Serialize)]
struct Progress {
    phase: Segment,
    index: usize,
    total: usize,
    level: usize,
    since: u64,
    settled: bool,
    #[serde(skip)]
    token: u64,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    slot: usize,
    revision: u64,
    round: usize,
    mode: &'static str,
    started: u64,
    checked: u64,
    checks: usize,
    activity: u64,
    output_at: u64,
    chars: usize,
    steps: Vec<(u64, &'static str)>,
    text: String,
    summary: String,
    clipped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<Progress>,
}
#[derive(Default)]
struct State {
    frame: Frame,
    last_check: Option<Instant>,
    body: String,
    summary: String,
}
impl State {
    fn note(&mut self, label: &'static str) {
        let f = &mut self.frame;
        if f.steps.last().is_some_and(|(_, s)| *s == label) {
            return;
        }
        if f.steps.len() >= 18 {
            f.steps.remove(0);
        }
        f.steps.push((now(), label));
        f.revision += 1;
    }
    // Keep private/diagnostic fields out of IPC even when a provider puts
    // tagged reasoning in the assistant's content across multiple chunks.
    fn preview(&self) -> Frame {
        let mut frame = self.frame.clone();
        if frame.mode != "finished" {
            let body = public_text(&self.body);
            let body = redact(&body, 512_000);
            frame.clipped |= body.chars().count() > 12000;
            frame.text = if frame.clipped {
                let prefix: String = body.chars().take(1800).collect();
                let tail: Vec<_> = body.chars().rev().take(10200).collect();
                format!(
                    "{prefix}\n… 中间部分已省略 …\n{}",
                    tail.into_iter().rev().collect::<String>()
                )
            } else {
                body
            };
            frame.summary = redact(&public_text(&self.summary), 2000);
        }
        frame
    }
}
pub fn public_text(s: &str) -> String {
    // Treat only an outer leading envelope as provider markup. A literal
    // <analysis> string inside a proposed file must survive byte for byte.
    let mut rest = s;
    loop {
        let start = rest.trim_start();
        if !start.starts_with('<') {
            return rest.to_owned();
        }
        let Some(end) = start.find('>') else {
            let partial = start.to_ascii_lowercase();
            return if ["<think", "<thinking", "<reasoning", "<analysis"]
                .iter()
                .any(|tag| partial.starts_with(tag) || tag.starts_with(&partial))
            {
                String::new()
            } else {
                rest.to_owned()
            };
        };
        let name = start[1..end]
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !matches!(
            name.as_str(),
            "think" | "thinking" | "analysis" | "reasoning"
        ) {
            return rest.to_owned();
        }
        let close = format!("</{name}>");
        let tail = &start[end + 1..];
        let Some(stop) = tail.to_ascii_lowercase().find(&close) else {
            return String::new();
        };
        rest = tail[stop + close.len()..].trim_start();
    }
}

#[derive(Clone, Default)]
pub struct Live(Arc<Mutex<State>>, Option<Arc<Mutex<crate::inference_usage::Meter>>>, Option<u64>);
impl Live {
    pub fn measured(&self, meter: Arc<Mutex<crate::inference_usage::Meter>>) -> Self {
        Self(self.0.clone(), Some(meter), self.2)
    }
    /// Share real local probes with the task's slot, never the packet body.
    /// A late callback from an older packet cannot update a newer one.
    pub fn segment(&self, phase: Segment, index: usize, total: usize, level: usize) -> Self {
        let mut s = self.0.lock().unwrap();
        s.last_check = None;
        s.frame.mode = "opening";
        s.frame.checked = 0;
        s.frame.activity = 0;
        s.frame.revision += 1;
        let token = s.frame.revision;
        s.frame.progress = Some(Progress { phase, index, total, level, since: now(), settled: false, token });
        s.note(match phase {
            Segment::Extract => "正在提取并核对分段",
            Segment::Reduce => "正在合并分段记录",
            Segment::Merge => "正在汇总已核对的分段",
            Segment::Reuse => "正在复用分段记录重新汇总",
        });
        Self(self.0.clone(), self.1.clone(), Some(token))
    }
    // Dispatch may be paused between physical requests. No client process
    // is running then; keep the verified count without inventing heartbeats.
    pub fn packet_checked(&self) {
        let Some(mut s) = self.current() else { return };
        if let Some(progress) = &mut s.frame.progress {
            if self.2 == Some(progress.token) {
                progress.settled = true;
                s.frame.revision += 1;
            }
        }
    }
    fn current(&self) -> Option<std::sync::MutexGuard<'_, State>> {
        let s = self.0.lock().unwrap();
        if let Some(token) = self.2 {
            if !s.frame.progress.as_ref().is_some_and(|p| p.token == token && !p.settled) {
                return None;
            }
        }
        Some(s)
    }
    pub fn measure(&self, update: impl FnOnce(&mut crate::inference_usage::Meter)) {
        if let Some(meter) = &self.1 {
            update(&mut meter.lock().unwrap());
        }
    }
    pub fn begin(&self, slot: usize) {
        let mut s = self.0.lock().unwrap();
        let mut previous = std::mem::take(&mut s.frame);
        let steps = std::mem::take(&mut previous.steps);
        *s = State::default();
        s.frame = Frame {
            slot,
            revision: previous.revision + 1,
            round: previous.round + 1,
            mode: "opening",
            started: now(),
            steps,
            ..Default::default()
        };
        s.note(if previous.round == 0 {
            "核对模型与执行通道"
        } else {
            "开始下一次请求"
        });
    }
    pub fn note(&self, label: &'static str) {
        if let Some(mut s) = self.current() { s.note(label); }
    }
    pub fn connected(&self, cli: bool) {
        let Some(mut s) = self.current() else { return };
        s.frame.mode = if cli { "cli" } else { "http" };
        s.last_check = None;
        s.frame.checked = 0;
        s.note(if cli {
            "已启动客户端"
        } else {
            "已发起直连请求"
        });
    }
    /// A probe observes the *local* process/request, never remote model health.
    /// It cannot change the last activity timestamp or initiate a second POST.
    pub fn probe(&self) {
        let Some(mut s) = self.current() else { return };
        if s.last_check
            .is_none_or(|i| i.elapsed() >= Duration::from_secs(INTERVAL.load(Relaxed)))
        {
            s.last_check = Some(Instant::now());
            s.frame.checked = now();
            s.frame.checks += 1;
            s.frame.revision += 1;
        }
    }
    pub fn activity(&self) {
        let Some(mut s) = self.current() else { return };
        s.frame.activity = now();
        s.frame.revision += 1;
    }
    pub fn delta(&self, part: &str) {
        self.emit(part, false, false);
    }
    pub fn summary(&self, part: &str) {
        self.emit(part, true, false);
    }
    pub fn replace(&self, answer: &str) {
        self.emit(answer, false, true);
    }
    fn emit(&self, text: &str, summary: bool, replace: bool) {
        if text.is_empty() {
            return;
        }
        let Some(mut s) = self.current() else { return };
        if self.2.is_some() {
            s.frame.activity = now();
            s.frame.revision += 1;
            return;
        }
        if replace && s.body.trim() == text.trim() {
            return;
        }
        let limit: usize = if summary { 8_192 } else { 512_000 };
        let buf = if summary { &mut s.summary } else { &mut s.body };
        if replace {
            buf.clear();
        }
        let mut keep = limit.saturating_sub(buf.len()).min(text.len());
        while !text.is_char_boundary(keep) {
            keep -= 1;
        }
        buf.push_str(&text[..keep]);
        if !summary {
            if replace {
                s.frame.chars = 0;
            }
            s.frame.chars += text.chars().count();
            s.frame.clipped |= keep < text.len();
        }
        let at = now();
        s.frame.output_at = at;
        s.frame.activity = at;
        s.note(if summary {
            "收到公开摘要"
        } else {
            "收到模型正文"
        });
        s.frame.revision += 1;
    }
    pub fn finish(&self, result: &Result<String, String>) {
        if self.2.is_some() { return; }
        if let Ok(answer) = result {
            self.replace(answer);
        }
        let mut s = self.0.lock().unwrap();
        s.frame.progress = None;
        s.note(if result.is_ok() {
            "已收到最终答复"
        } else {
            "请求已结束"
        });
        s.frame = s.preview();
        s.frame.mode = "finished";
        s.body = String::new();
        s.summary = String::new();
    }
    fn changed(&self, known: u64) -> Option<Frame> {
        let s = self.0.lock().unwrap();
        (s.frame.revision > known).then(|| s.preview())
    }
}

#[derive(Default)]
pub struct Board(Mutex<BTreeMap<usize, Live>>);
impl Board {
    pub fn slot(&self, slot: usize) -> Live {
        self.0.lock().unwrap().entry(slot).or_default().clone()
    }
    pub fn frames(&self, known: &[u64]) -> Vec<Frame> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter_map(|(index, monitor)| monitor.changed(known.get(*index).copied().unwrap_or(0)))
            .collect()
    }
}

static CHATS: LazyLock<Mutex<HashMap<String, (Live, Arc<AtomicBool>)>>> =
    LazyLock::new(Default::default);
pub struct Chat {
    id: String,
    pub live: Live,
    pub stop: Arc<AtomicBool>,
}
impl Chat {
    pub fn register(request_id: Option<String>) -> Result<Self, String> {
        let id = request_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let mut map = CHATS.lock().unwrap();
        if id.is_empty() || id.len() > 100 || map.contains_key(&id) {
            return Err("请求编号无效或重复".into());
        }
        let live = Live::default();
        live.begin(0);
        let stop = Arc::new(AtomicBool::new(false));
        map.insert(id.clone(), (live.clone(), stop.clone()));
        Ok(Self { id, live, stop })
    }
}
impl Drop for Chat {
    fn drop(&mut self) {
        CHATS.lock().unwrap().remove(&self.id);
    }
}
#[tauri::command]
pub fn route_live(id: String, known: u64) -> Option<Frame> {
    let live = CHATS.lock().unwrap().get(&id)?.0.clone();
    live.changed(known)
}
#[tauri::command]
pub fn route_cancel(id: String) -> bool {
    if let Some((_, stop)) = CHATS.lock().unwrap().get(&id) {
        stop.store(true, std::sync::atomic::Ordering::Release);
        true
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn packet_heartbeats_reach_the_task_but_private_deltas_and_late_callbacks_do_not() {
        let board = Board::default();
        let outer = board.slot(3);
        outer.begin(3);
        let first = outer.segment(Segment::Extract, 1, 2, 0)
            .measured(Arc::new(Mutex::new(Default::default())));
        first.connected(true);
        first.probe();
        let start = board.frames(&[]).remove(0);
        assert_eq!((start.mode, start.checks, start.round), ("cli", 1, 1));
        assert!(start.checked > 0 && start.activity == 0);
        first.delta("PRIVATE_NOTE");
        first.summary("SECRET_SUMMARY");
        first.replace("RAW_ENVELOPE");
        let current = board.frames(&[]).remove(0);
        let json = serde_json::to_value(&current).unwrap();
        assert_eq!(json["progress"]["phase"], "extract");
        assert_eq!(json["progress"]["index"], 1);
        assert!(json["progress"].get("token").is_none());
        assert!(current.revision > start.revision && current.activity > 0);
        assert_eq!((current.chars, current.output_at), (0,0));
        assert!(current.text.is_empty() && current.summary.is_empty());
        first.packet_checked();
        let settled = board.frames(&[]).remove(0);
        assert!(settled.progress.unwrap().settled);
        first.activity();
        first.probe();
        assert!(board.frames(&[0,0,0,settled.revision]).is_empty());
        let second = outer.segment(Segment::Extract, 2, 2, 0);
        let before = board.frames(&[]).remove(0);
        assert_eq!((before.checked, before.activity), (0,0));
        first.probe();
        first.connected(true);
        first.activity();
        first.delta("LATE");
        assert!(board.frames(&[0,0,0,before.revision]).is_empty());
        second.connected(false);
        second.probe();
        let next = board.frames(&[]).remove(0);
        assert_eq!((next.checks, next.mode, next.round), (2,"http",1));
        assert_eq!(next.progress.unwrap().index, 2);
        let merge = outer.segment(Segment::Merge, 2, 2, 0);
        merge.delta("PRIVATE_CHECKS");
        outer.finish(&Ok("最终交付".into()));
        merge.activity();
        merge.delta("LATE_CHECKS");
        let done = board.frames(&[]).remove(0);
        assert!(done.progress.is_none());
        assert_eq!((done.mode, done.text.as_str()), ("finished","最终交付"));
        outer.begin(3);
        let retry = outer.segment(Segment::Reuse, 1, 1, 0);
        retry.replace("WRONG_MARKS");
        outer.finish(&Err("拒绝".into()));
        let failed = board.frames(&[]).remove(0);
        assert!(failed.progress.is_none() && failed.text.is_empty());
        assert_eq!((failed.round, failed.chars), (2,0));
    }

    #[test]
    fn probes_are_not_output_or_lease_changes() {
        let board = Board::default();
        let a = board.slot(1);
        a.begin(1);
        a.connected(true);
        a.probe();
        let before = board.frames(&[]).remove(0);
        assert!(before.checked > 0);
        assert_eq!((before.chars, before.output_at, before.activity), (0, 0, 0));
        assert!(board.frames(&[0, before.revision]).is_empty());
        a.activity();
        let active = board.frames(&[]).remove(0);
        assert!(active.activity > 0);
        assert_eq!(active.output_at, 0);
        a.delta("one");
        let b = board.slot(2);
        b.begin(2);
        b.delta("two");
        let f = board.frames(&[]);
        assert_eq!([&f[0].text[..], &f[1].text[..]], ["one", "two"]);
        a.finish(&Ok("one".into()));
        a.note("已核对任务结果");
        a.begin(1);
        let current = board.frames(&[0, f[0].revision, f[1].revision]);
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].round, 2);
        assert!(current[0].text.is_empty());
        assert!(monitor_config(0, true, None).is_err());
        assert!(monitor_config(301, false, None).is_err());
    }
    #[test]
    fn transient_preview_filters_private_envelopes_secrets_and_limits_size() {
        let a = Live::default();
        a.begin(1);
        for s in ["<thi", "nk>不应显示", "</thi", "nk>"] {
            a.delta(s);
            assert_eq!(a.changed(0).unwrap().text, "");
        }
        a.delta("公开答复\napi_key=SECRET_NEVER_DISCLOSE_THIS\n");
        let body = a.changed(0).unwrap().text;
        assert!(body.contains("公开答复") && !body.contains("SECRET"));
        a.replace(&"很长".repeat(8500));
        a.finish(&Ok("很长".repeat(8500)));
        let short = a.changed(0).unwrap();
        assert!(short.clipped && short.text.chars().count() < 12100);
        let markup = r#"{"summary":"ok","files":[{"content":"<analysis>value</analysis>"}]}"#;
        assert_eq!(public_text(markup), markup);
    }
    #[test]
    fn chat_cancellation_is_scoped_and_self_cleaning() {
        let a = Chat::register(Some("one".into())).unwrap();
        let b = Chat::register(Some("two".into())).unwrap();
        assert!(Chat::register(Some("one".into())).is_err());
        assert!(route_cancel("one".into()));
        assert!(a.stop.load(Relaxed) && !b.stop.load(Relaxed));
        drop(a);
        assert!(!route_cancel("one".into()));
        assert!(route_live("one".into(), 0).is_none());
        assert!(route_live("two".into(), 0).is_some());
    }
}
