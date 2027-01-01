//! Read-only excerpts of *unfinished* public streams. No Tauri command for
//! writing them and no connection to the receipt store or model context.
use super::{public_text, Board, Chats, Live, CHATS};
use crate::collaboration::redact_full;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;

const DATABASE: &str = "interrupted-output.sqlite3";
const ERROR: &str = "无法访问本机中断输出记录。";

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Scope {
    project_id: String, // empty only for a solo chat
    room_id: String,
    id: String, // request ID or run ID
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Output {
    slot: u32,
    task_id: String,
    round: u32,
    chars: u32,
    clipped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
}

pub(crate) type Snapshot = (Scope, Output);

impl Live {
    fn interrupted(&self, task: impl FnOnce(usize, u64) -> Option<String>) -> Option<Output> {
        let state = self.0.lock().ok()?;
        let f = &state.frame;
        if f.round == 0 || f.mode == "finished" || f.progress.is_some() {
            return None;
        }
        let task_id = task(f.slot, f.started)?;
        // Same disclosure boundary as preview(), before its 12k display cut.
        // Never serialize State: private envelopes may span multiple chunks.
        let text = redact_full(&public_text(&state.body));
        let summary = redact_full(&public_text(&state.summary));
        if text.trim().is_empty() && summary.trim().is_empty() {
            return None;
        }
        Some(Output {
            slot: f.slot.try_into().ok()?,
            task_id,
            round: f.round.try_into().ok()?,
            chars: (text.chars().count() + summary.chars().count())
                .try_into()
                .ok()?,
            clipped: f.clipped || state.summary_clipped,
            text: Some(text),
            summary: Some(summary),
        })
    }
}

impl Board {
    pub(crate) fn collect_interrupted(
        &self,
        project_id: &str,
        room_id: &str,
        id: &str,
        outputs: &mut Vec<Snapshot>,
        task: impl Fn(usize, u64) -> Option<String>,
    ) {
        if project_id.is_empty() || room_id.is_empty() {
            return;
        }
        let Ok(slots) = self.slots.lock() else { return };
        for live in slots.values() {
            if let Some(output) = live.interrupted(&task) {
                outputs.push((
                    Scope {
                        project_id: project_id.into(),
                        room_id: room_id.into(),
                        id: id.into(),
                    },
                    output,
                ));
            }
        }
    }
}

fn solo_outputs(chats: &Chats) -> Vec<Snapshot> {
    chats
        .active
        .iter()
        .filter_map(|(id, chat)| {
            let room_id = chat.room_id.as_ref()?;
            if chat.stop.load(Ordering::Acquire) {
                return None;
            }
            let output = chat.live.interrupted(|_, _| Some(String::new()))?;
            Some((
                Scope {
                    project_id: String::new(),
                    room_id: room_id.clone(),
                    id: id.clone(),
                },
                output,
            ))
        })
        .collect()
}

pub(crate) fn save_on_exit() -> Result<(), String> {
    let mut outputs = CHATS
        .lock()
        .map(|chats| solo_outputs(&chats))
        .unwrap_or_default();
    crate::collaboration::collect_interrupted(&mut outputs);
    if outputs.is_empty() {
        return Ok(());
    }
    let dir = crate::profile_dir()?;
    std::fs::create_dir_all(&dir).map_err(|_| ERROR)?;
    let mut db = Connection::open(dir.join(DATABASE)).map_err(|_| ERROR)?;
    save(&mut db, &outputs).map_err(|_| ERROR.into())
}

fn save(db: &mut Connection, outputs: &[Snapshot]) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS interrupted(
        project TEXT NOT NULL, room TEXT NOT NULL, request TEXT NOT NULL,
        slot INTEGER NOT NULL, task TEXT NOT NULL, round INTEGER NOT NULL,
        chars INTEGER NOT NULL, clipped INTEGER NOT NULL,
        text TEXT NOT NULL, summary TEXT NOT NULL,
        PRIMARY KEY(project,room,request,slot)) WITHOUT ROWID;",
    )?;
    for (scope, item) in outputs {
        tx.execute(
            "INSERT OR REPLACE INTO interrupted
            (project,room,request,slot,task,round,chars,clipped,text,summary)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                scope.project_id,
                scope.room_id,
                scope.id,
                item.slot,
                item.task_id,
                item.round,
                item.chars,
                item.clipped,
                item.text,
                item.summary
            ],
        )?;
    }
    tx.commit()
}

fn open(flags: OpenFlags) -> Result<Option<Connection>, String> {
    let path = crate::profile_dir()?.join(DATABASE);
    if !path.try_exists().map_err(|_| ERROR)? {
        return Ok(None);
    }
    Connection::open_with_flags(path, flags)
        .map(Some)
        .map_err(|_| ERROR.into())
}

fn read(db: &Connection, scope: &Scope, slot: Option<u32>) -> rusqlite::Result<Vec<Output>> {
    // A collapsed disclosure only needs the index. Fetch one bounded body
    // on demand, never the full set of parallel streams from a room.
    let mut statement = db.prepare(
        "SELECT slot,task,round,chars,clipped,
        CASE WHEN ?4 IS NOT NULL THEN text END, CASE WHEN ?4 IS NOT NULL THEN summary END
        FROM interrupted WHERE project=?1 AND room=?2 AND request=?3
        AND (?4 IS NULL OR slot=?4) ORDER BY slot",
    )?;
    let rows = statement.query_map(
        params![scope.project_id, scope.room_id, scope.id, slot],
        |row| {
            Ok(Output {
                slot: row.get(0)?,
                task_id: row.get(1)?,
                round: row.get(2)?,
                chars: row.get(3)?,
                clipped: row.get(4)?,
                text: row.get(5)?,
                summary: row.get(6)?,
            })
        },
    )?;
    rows.collect()
}

#[tauri::command]
pub(crate) async fn read_interrupted_output(
    scope: Scope,
    slot: Option<u32>,
) -> Result<Vec<Output>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(db) = open(OpenFlags::SQLITE_OPEN_READ_ONLY)? else {
            return Ok(Vec::new());
        };
        read(&db, &scope, slot).map_err(|_| ERROR.to_string())
    })
    .await
    .map_err(|_| ERROR)?
}

fn clear(db: &mut Connection, rooms: &[(String, String)]) -> rusqlite::Result<()> {
    db.pragma_update(None, "secure_delete", true)?;
    let tx = db.transaction()?;
    for (project, room) in rooms {
        tx.execute(
            "DELETE FROM interrupted WHERE project=?1 AND room=?2",
            params![project, room],
        )?;
    }
    tx.commit()
}

#[tauri::command]
pub(crate) async fn clear_interrupted_output(rooms: Vec<(String, String)>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(mut db) = open(OpenFlags::SQLITE_OPEN_READ_WRITE)? else {
            return Ok(());
        };
        clear(&mut db, &rooms).map_err(|_| ERROR.to_string())
    })
    .await
    .map_err(|_| ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::{ActiveChat, Segment, SUMMARY_LIMIT};

    fn solo(id: &str, room: &str) -> ActiveChat {
        let entry = ActiveChat {
            room_id: (!room.is_empty()).then(|| room.to_owned()),
            live: Live::default(),
            stop: Default::default(),
        };
        entry.live.begin(0);
        entry.live.delta(id);
        entry
    }

    #[test]
    fn keeps_public_indentation_and_line_endings_without_archiving_empty_streams() {
        let body = "  正文\r\n\t内容 \n";
        let live = solo(body, "a").live;
        live.summary("  公开\n");
        let output = live.interrupted(|_, _| Some(String::new())).unwrap();
        assert_eq!(output.text.as_deref(), Some(body));
        assert_eq!(output.summary.as_deref(), Some("  公开\n"));
        assert!(solo(" \n\t ", "a")
            .live
            .interrupted(|_, _| Some(String::new()))
            .is_none());
    }

    #[test]
    fn only_active_owned_solo_calls_have_an_excerpt_and_reads_are_passive() {
        let mut chats = Chats::default();
        let stopped = solo("手动停止", "a");
        stopped.stop.store(true, Ordering::Release);
        chats.active.insert("stop".into(), stopped);
        chats.active.insert("old".into(), solo("无房间", ""));
        chats.active.insert("one".into(), solo("第一段", "a"));
        chats.active.insert("two".into(), solo("第二段", "b"));
        let output = solo_outputs(&chats);
        assert_eq!(output.len(), 2);
        assert!(chats.receipts.is_empty());
        assert_eq!(chats.active.len(), 4);
        let a = chats.active.get("one").unwrap();
        a.live.delta(" 继续");
        assert_eq!(a.live.changed(0).unwrap().text, "第一段 继续");
        assert_eq!(
            output
                .iter()
                .find(|(s, _)| s.id == "one")
                .unwrap()
                .1
                .text
                .as_deref(),
            Some("第一段")
        );
    }

    #[test]
    fn partial_output_keeps_only_public_text_and_summary_not_private_or_packet_data() {
        let live = Live::default();
        live.begin(1);
        live.probe();
        let sample = || live.interrupted(|_, _| Some("t".into()));
        assert!(sample().is_none());
        live.delta("<thi");
        live.delta("nk>SECRET_HIDDEN");
        live.summary("<analysis>SECRET_SUMMARY");
        assert!(sample().is_none());
        live.delta("</think>正文\napi_key=SECRET_NEVER_DISCLOSE_THIS\n第二行");
        live.summary("</analysis>公开摘要\npassword=SECRET_DO_NOT_RETAIN");
        let item = sample().unwrap();
        assert_eq!(
            item.text.as_deref(),
            Some("正文\n[已隐藏可能的凭据]\n第二行")
        );
        assert!(item.summary.as_deref().unwrap().contains("公开摘要"));
        assert!(!serde_json::to_string(&item).unwrap().contains("SECRET"));
        live.finish(&Ok("公开结果".into()));
        assert!(sample().is_none());
        live.begin(1);
        let packet = live.segment(Segment::Extract, 1, 2, 0);
        packet.summary("受保护的工作记录");
        packet.delta("受保护的输入");
        assert!(sample().is_none());
        live.finish(&Err("请求失败".into()));
        assert!(sample().is_none());
    }

    #[test]
    fn long_output_preserves_the_middle_and_marks_only_real_buffer_limits() {
        let live = Live::default();
        live.begin(0);
        let body = format!("{}中间标记{}", "合成🌿".repeat(3200), "甲乙".repeat(6200));
        live.delta(&body);
        assert!(live.changed(0).unwrap().clipped);
        let sample = || live.interrupted(|_, _| Some(String::new())).unwrap();
        let saved = sample();
        assert_eq!(saved.text.unwrap(), body);
        assert!(!saved.clipped);
        live.replace(&"测".repeat(super::super::BODY_LIMIT / 3 + 2));
        let clipped = sample();
        assert!(clipped.clipped);
        assert!(clipped.text.unwrap().len() <= super::super::BODY_LIMIT);
        live.replace("替换较短的片段");
        assert!(!sample().clipped);
        live.summary(&"文".repeat(SUMMARY_LIMIT));
        assert!(sample().clipped);
        live.begin(0);
        live.summary("仅有公开摘要");
        let new = sample();
        assert_eq!(new.round, 2);
        assert!(!new.clipped);
        assert_eq!(new.text.as_deref(), Some(""));
        assert_eq!(new.summary.as_deref(), Some("仅有公开摘要"));
    }

    #[test]
    fn reopen_is_scoped_lazy_and_idempotent_for_parallel_tasks_planning_and_chat() {
        let board = Board::default();
        for slot in 0..5 {
            let active = board.slot(slot);
            active.begin(slot);
            active.delta(&format!("任务片段{slot}"));
        }
        board.slot(2).finish(&Ok("已经完成".into()));
        board.slot(1).begin(1);
        board.slot(1).delta("最新一轮片段");
        let mut entries = Vec::new();
        board.collect_interrupted("p", "a", "run", &mut entries, |i, _| {
            (i != 4).then(|| {
                if i == 0 {
                    String::new()
                } else {
                    format!("task{i}")
                }
            })
        });
        assert_eq!(entries.len(), 3);
        let project = entries[0].0.clone();
        let mut chats = Chats::default();
        chats.active.insert("run".into(), solo("单聊片段", "a"));
        entries.extend(solo_outputs(&chats));
        let chat = entries.last().unwrap().0.clone();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(DATABASE);
        {
            let mut db = Connection::open(&file).unwrap();
            save(&mut db, &entries).unwrap();
            save(&mut db, &entries).unwrap();
        }
        let mut db = Connection::open(&file).unwrap();
        let index = read(&db, &project, None).unwrap();
        assert_eq!(index.iter().map(|o| o.slot).collect::<Vec<_>>(), [0, 1, 3]);
        assert!(index
            .iter()
            .all(|o| o.text.is_none() && o.summary.is_none()));
        assert!(!serde_json::to_string(&index).unwrap().contains("片段"));
        let one = read(&db, &project, Some(1)).unwrap().remove(0);
        assert_eq!(one.task_id, "task1");
        assert_eq!(one.round, 2);
        assert_eq!(one.text.as_deref(), Some("最新一轮片段"));
        assert!(read(&db, &project, Some(2)).unwrap().is_empty());
        assert_eq!(
            read(&db, &project, Some(3)).unwrap()[0].text.as_deref(),
            Some("任务片段3")
        );
        for wrong in [
            Scope {
                room_id: "b".into(),
                ..project.clone()
            },
            Scope {
                project_id: "q".into(),
                ..project.clone()
            },
            Scope {
                id: "old".into(),
                ..project.clone()
            },
        ] {
            assert!(read(&db, &wrong, None).unwrap().is_empty());
            assert!(read(&db, &wrong, Some(1)).unwrap().is_empty());
        }
        assert_eq!(
            read(&db, &chat, Some(0)).unwrap()[0].text.as_deref(),
            Some("单聊片段")
        );
        clear(&mut db, &[("p".into(), "a".into())]).unwrap();
        assert!(read(&db, &project, None).unwrap().is_empty());
        assert_eq!(read(&db, &chat, None).unwrap().len(), 1);
    }
}
