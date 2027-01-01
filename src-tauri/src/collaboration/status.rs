//! Conditional reads for the UI. The plan version is an authorization boundary,
//! not a change counter: events, output and receipts can change within a version.
use super::{Run, View};
use serde::Serialize;
use std::ops::{Deref, DerefMut};

// Both fields live under the same Run mutex. Keep the counter out of View so
// restoring history or replacing a plan can never restore an earlier counter.
pub(super) struct TrackedView {
    value: View,
    revision: u64,
}

impl TrackedView {
    pub(super) fn new(value: View) -> Self {
        Self { value, revision: 0 }
    }

    fn cursor(&self) -> String {
        format!("{}:{}", self.value.id, self.revision)
    }
}

impl Deref for TrackedView {
    type Target = View;

    fn deref(&self) -> &View {
        &self.value
    }
}

impl DerefMut for TrackedView {
    fn deref_mut(&mut self) -> &mut View {
        // A no-op write can cost one extra refresh. Never miss a mutation.
        self.revision = self.revision.wrapping_add(1);
        emit_flow_changed(&self.value.id, self.value.version, &self.value.status);
        &mut self.value
    }
}

#[derive(Clone, Serialize)]
struct FlowChangedEvent {
    id: String,
    version: u32,
    status: String,
}

fn emit_flow_changed(id: &str, version: u32, status: &str) {
    use std::{
        collections::HashMap,
        sync::{LazyLock, Mutex},
        time::{Duration, Instant},
    };
    static LAST: LazyLock<Mutex<HashMap<String, (Instant, u32, String)>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));
    let should_emit = if let Ok(mut map) = LAST.lock() {
        let now = Instant::now();
        let emit = match map.get(id) {
            None => true,
            Some((at, prev_ver, prev_status)) => {
                *prev_ver != version
                    || prev_status != status
                    || now.duration_since(*at) >= Duration::from_millis(120)
            }
        };
        if emit {
            map.insert(id.to_owned(), (now, version, status.to_owned()));
        }
        emit
    } else {
        true
    };
    if should_emit {
        crate::workbuddy::emit_event(
            "agentschat:flow-changed",
            FlowChangedEvent {
                id: id.to_owned(),
                version,
                status: status.to_owned(),
            },
        );
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Status {
    Full(View),
    Changed { cursor: String, view: View },
}

impl Run {
    pub(super) fn poll_status(&self, known: Option<&str>) -> Option<Status> {
        // Explicit reads (including recovery) still receive the original View.
        let Some(known) = known else {
            return Some(Status::Full(self.public_snapshot()));
        };
        // Sample *before* checkpointing and cloning. A concurrent write may
        // cause a repeat read, but can never be acknowledged before delivery.
        let mut cursor = self.view.lock().unwrap().cursor();
        if known == cursor {
            return None;
        }
        let (view, saved) = self.checked_snapshot();
        if !saved {
            // Keep retrying a failed ledger checkpoint on the normal cadence.
            cursor.clear();
        }
        Some(Status::Changed { cursor, view })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collaboration::tests::spec;

    #[test]
    fn conditional_reads_follow_changes_within_a_plan_and_full_replacements() {
        let dir = tempfile::tempdir().unwrap();
        let run = Run::new(spec(dir.path())).unwrap();
        let Some(Status::Changed { cursor, view }) = run.poll_status(Some("")) else {
            panic!("missing initial snapshot");
        };
        let full = serde_json::to_value(run.poll_status(None)).unwrap();
        assert_eq!(full, serde_json::to_value(&view).unwrap());
        assert!(run.poll_status(Some(&cursor)).is_none());
        assert!(run.poll_status(Some("another-run:0")).is_some());
        run.view.lock().unwrap().event("合成调度事件");
        let Some(Status::Changed {
            cursor: next,
            view: changed,
        }) = run.poll_status(Some(&cursor))
        else {
            panic!("missed an event");
        };
        assert_eq!(view.version, changed.version);
        assert_eq!(changed.events.last().unwrap().text, "合成调度事件");
        assert!(run.poll_status(Some(&next)).is_none());
        **run.view.lock().unwrap() = view;
        assert!(run.poll_status(Some(&next)).is_some());
        assert!(run.poll_status(Some(&cursor)).is_some());
    }
}
