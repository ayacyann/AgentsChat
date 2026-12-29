//! One local intention per message, independent of the last 50 UI receipts.
//! Transactions end before network calls. Only opaque IDs, digests, time and
//! disposition are kept in the receipt tables. Optional user-confirmed notes
//! and task facts use separate tables. No prompts or raw model responses.
use super::{evidence::digest, types::*};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use std::sync::{LazyLock, Mutex};
use uuid::Uuid;

static SESSION: LazyLock<String> = LazyLock::new(|| Uuid::new_v4().to_string());
static STORE: LazyLock<Mutex<Option<Connection>>> = LazyLock::new(Default::default);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Origin {
    pub run_id: String,
    pub message_id: String,
    pub sent_at: u64,
    pub message: String,
    // Always filled by the host from validated bytes, never from the IPC origin.
    #[serde(skip)]
    pub image_ids: Vec<String>,
    #[serde(default)]
    pub retry_of: Option<String>,
}

impl Origin {
    fn fingerprint(&self) -> String {
        if self.image_ids.is_empty() {
            return digest(&self.message);
        }
        // Keep legacy text receipts valid, including retries after an upgrade.
        digest(serde_json::to_vec(&("picture-message-v1", &self.message, &self.image_ids)).unwrap())
    }
}

fn db_error(_: rusqlite::Error) -> String {
    "本机回执库不可用，已停止投递。请查看原轮记录，避免重复发送。".into()
}

fn init(db: &Connection) -> Res<()> {
    db.busy_timeout(std::time::Duration::from_secs(4)).map_err(db_error)?;
    db.execute_batch("PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS flow_runs(
            id TEXT PRIMARY KEY, scope TEXT NOT NULL, root TEXT NOT NULL,
            ended INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS flow_receipts(
            id TEXT PRIMARY KEY, run TEXT NOT NULL, content TEXT NOT NULL,
            owner TEXT NOT NULL, receipt TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS receipt_run ON flow_receipts(run);
        CREATE TABLE IF NOT EXISTS project_notes(
            id TEXT NOT NULL, revision INTEGER NOT NULL, project TEXT NOT NULL, room TEXT NOT NULL,
            policy TEXT NOT NULL, shared INTEGER NOT NULL, withdrawn INTEGER NOT NULL,
            payload TEXT NOT NULL, PRIMARY KEY(id,revision));
        CREATE INDEX IF NOT EXISTS notes_project ON project_notes(project,policy);
        CREATE TABLE IF NOT EXISTS task_facts(
            run TEXT PRIMARY KEY, project TEXT NOT NULL, room TEXT NOT NULL, policy TEXT NOT NULL,
            payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS flow_readonly_receipts(
            run TEXT PRIMARY KEY,
            payload TEXT NOT NULL);").map_err(db_error)
}

fn open() -> Res<Connection> {
    #[cfg(test)]
    let db = Connection::open_in_memory().map_err(db_error)?;
    #[cfg(not(test))]
    let db = {
        let dir = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
            .map(std::path::PathBuf::from).filter(|path| path.is_absolute())
            .or_else(dirs::data_local_dir).ok_or("无法定位应用数据目录")?.join("AgentsChat");
        std::fs::create_dir_all(&dir).map_err(|_| "无法打开应用回执目录")?;
        Connection::open(dir.join("project-receipts.sqlite3")).map_err(db_error)?
    };
    init(&db)?;
    Ok(db)
}

pub(super) fn transaction<T>(f: impl FnOnce(&Connection) -> Res<T>) -> Res<T> {
    let mut slot = STORE.lock().map_err(|_| "回执库锁不可用")?;
    if slot.is_none() { *slot = Some(open()?); }
    let tx = slot.as_mut().unwrap()
        .transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let result = f(&tx)?;
    tx.commit().map_err(db_error)?;
    Ok(result)
}

pub(super) fn scope(project: &str, room: &str) -> Res<String> {
    for value in [project, room] {
        if value.trim().is_empty() || value.len() > 180 || value.chars().any(char::is_control) {
            return Err("项目或房间标识无效".into());
        }
    }
    Ok(digest(serde_json::to_vec(&(project,room)).unwrap()))
}

pub fn register(v: &View, root: &str) -> Res<()> {
    let binding = scope(&v.project_id, &v.room_id)?;
    transaction(|db| {
        db.execute("INSERT INTO flow_runs (id,scope,root) VALUES (?1,?2,?3)",
            params![v.id, binding, digest(root)]).map_err(db_error)?;
        Ok(())
    })
}

pub fn end(id: &str) -> Res<()> {
    transaction(|db| {
        db.execute("UPDATE flow_runs SET ended=1 WHERE id=?1", [id]).map_err(db_error)?;
        Ok(())
    })
}

fn binding(db: &Connection, id: &str, project: &str, room: &str) -> Res<(String,bool)> {
    db.query_row("SELECT root,ended FROM flow_runs WHERE id=?1 AND scope=?2",
        params![id, scope(project,room)?], |row| Ok((row.get(0)?,row.get(1)?)))
        .optional().map_err(db_error)?.ok_or_else(|| "原轮或会话无法核验，禁止改投其他任务".into())
}

/// An archived public report is a planning hint only. For ledger-era records
/// also require the original room, folder and a terminal source. Old reports
/// predate the ledger and carry no authority, test evidence or reusable grants.
pub(super) fn check_report_source(spec: &Spec) -> Res<()> {
    let room = scope(&spec.project_id, &spec.room_id)?;
    transaction(|db| {
        let record: Option<(String, String, bool)> = db.query_row(
            "SELECT scope,root,ended FROM flow_runs WHERE id=?1",
            [&spec.report_source_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).optional().map_err(db_error)?;
        if record.is_some_and(|(s, root, ended)| s != room || root != digest(&spec.root) || !ended) {
            return Err("来源报告不属于当前项目和会话，或原轮尚未结束。未发起规划。".into());
        }
        Ok(())
    })
}

fn read(db: &Connection, id: &str) -> Res<Option<(AppendMessage,String)>> {
    let data: Option<(String,String,String,String)> = db.query_row(
        "SELECT receipt,content,owner,run FROM flow_receipts WHERE id=?1",[id],
        |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(db_error)?;
    let Some((json,content,owner,run)) = data else { return Ok(None) };
    let invalid = "本机回执已损坏，无法核验原轮。请保留记录，暂勿重新发送。";
    let mut record: AppendMessage = serde_json::from_str(&json).map_err(|_| invalid)?;
    // JSON may still parse if it was truncated into an older shape or assigned
    // to another row. Never use such a receipt as proof of success or failure.
    if record.id != id || record.run_id != run || run.is_empty() || owner.is_empty()
        || record.sent_at == 0 || content.len() != 64 || !content.bytes().all(|b| b.is_ascii_hexdigit())
        || !matches!(record.status.as_str(), "queued"|"processing"|"applied"|"failed"|"stopped"|"cancelled"|"unknown")
        || !matches!(record.guidance.as_str(), ""|"queued"|"adopted"|"unused")
        || (record.needs_plan && record.status != "applied")
        || (record.image_not_sent && record.status != "failed")
        || record.successor.as_ref().is_some_and(|next|!record.needs_plan || next.is_empty() || next == &run)
    {
        return Err(invalid.into());
    }
    if owner != *SESSION && matches!(record.status.as_str(),"processing"|"queued") {
        record.status = "unknown".into();
        record.error = "原进程未确认结果，可能已经执行或计费，请核对原轮。".into();
    }
    Ok(Some((record,content)))
}

pub fn receipt(run: &str, project: &str, room: &str, id: &str) -> Res<AppendMessage> {
    transaction(|db| {
        binding(db, run, project, room)?;
        let (record,_) = read(db,id)?.ok_or("尚无可核验的回执，不能确认是否已执行")?;
        if record.run_id != run { return Err("该消息属于其他执行轮次".into()); }
        Ok(record)
    })
}

fn store(db: &Connection, record: &AppendMessage, hash: &str) -> Res<()> {
    let mut safe = record.clone();
    // Provider errors may contain excerpts, URLs or credentials.
    if !safe.error.is_empty() {
        safe.error = match safe.status.as_str() {
            "failed" if safe.image_not_sent => "图片预检未通过，未发送图片。请检查主控和图片通道设置。",
            "unknown" => "结果待核，可能已执行或计费",
            "stopped" => "原轮已停止",
            _ => "主控未处理成功，请查看原轮记录",
        }.into();
    }
    db.execute("INSERT INTO flow_receipts(id,run,content,owner,receipt) VALUES(?1,?2,?3,?4,?5)
        ON CONFLICT(id) DO UPDATE SET receipt=excluded.receipt",
        params![record.id,record.run_id,hash,&*SESSION,serde_json::to_string(&safe).unwrap()])
        .map_err(db_error)?;
    Ok(())
}

fn claim_in(db: &Connection, origin: &Origin, project: &str, room: &str, version: u32,
    successor_only: bool) -> Res<(AppendMessage,bool)> {
    let (_,ended) = binding(db,&origin.run_id,project,room)?;
    if origin.message_id.is_empty() || origin.message_id.len() > 150
        || origin.message_id.chars().any(char::is_control)
        || origin.sent_at == 0 || origin.message.trim().is_empty()
        || origin.message.chars().count() > 4000 {
        return Err("消息标识、时间或正文无效".into());
    }
    let fingerprint = origin.fingerprint();
    if let Some((old,hash)) = read(db,&origin.message_id)? {
        if hash != fingerprint || old.run_id != origin.run_id || old.retry_of != origin.retry_of {
            return Err("同一消息 ID 的正文或目标冲突，已拒绝重复投递".into());
        }
        return Ok((old,false));
    }
    if ended != successor_only {
        return Err("原轮状态已变化，请核对后选择对应操作".into());
    }
    if let Some(id) = &origin.retry_of {
        let (old,hash) = read(db,id)?.ok_or("找不到原消息，无法重试")?;
        if !matches!(old.status.as_str(), "failed" | "stopped")
            || old.run_id != origin.run_id || hash != fingerprint {
            return Err("只能对原轮已确认失败或停止的消息重新尝试".into());
        }
    }
    let next = AppendMessage {
        id: origin.message_id.clone(), run_id: origin.run_id.clone(), time: now(), updated: now(),
        sent_at: origin.sent_at, version, retry_of: origin.retry_of.clone(),
        status: if ended { "applied" } else { "queued" }.into(),
        needs_plan: ended, ..Default::default()
    };
    store(db,&next,&fingerprint)?;
    Ok((next,true))
}

pub fn claim(origin: &Origin, project: &str, room: &str, version: u32) -> Res<(AppendMessage,bool)> {
    transaction(|db| claim_in(db,origin,project,room,version,false))
}

pub fn update(record: &AppendMessage) -> Res<AppendMessage> {
    transaction(|db| {
        let (mut old,hash) = read(db,&record.id)?.ok_or("回执不存在")?;
        if old.run_id != record.run_id || old.sent_at != record.sent_at || old.retry_of != record.retry_of {
            return Err("消息目标或原投递信息冲突".into());
        }
        if matches!(old.status.as_str(),"applied"|"failed"|"stopped"|"cancelled"|"unknown") {
            if old.status == "applied" && old.guidance == "queued" && record.guidance == "adopted" {
                old.guidance = "adopted".into();
                old.updated = now();
                store(db,&old,&hash)?;
            }
            return Ok(old);
        }
        store(db,record,&hash)?;
        Ok(record.clone())
    })
}

/// A finished-room follow-up consumes one planning call. A failure before
/// registration leaves needs_plan=true so the user can resume only this step.
pub fn successor(spec: &Spec, root: &str, origin: &Origin, target: Option<&str>) -> Res<AppendMessage> {
    transaction(|db| {
        let (old_root,ended) = binding(db,&origin.run_id,&spec.project_id,&spec.room_id)?;
        if !ended || digest(root) != old_root || spec.goal != format!("用户追加要求：\n{}",origin.message.trim()) {
            return Err("后继计划的来源、项目目录或消息不一致".into());
        }
        let (mut record,_) = claim_in(db,origin,&spec.project_id,&spec.room_id,0,true)?;
        if !record.needs_plan || record.status != "applied" {
            return Err("原消息不允许再次创建计划，请核对原轮处理状态".into());
        }
        if let Some(target) = target {
            if record.successor.is_some() { return Err("已存在后继计划，请核对原轮".into()); }
            record.successor = Some(target.to_owned());
            record.updated = now();
            store(db,&record,&origin.fingerprint())?;
        }
        Ok(record)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(run: &str, n: usize) -> Origin {
        Origin { run_id: run.into(), message_id: format!("{run}-{n}"), sent_at: 77,
            message: "same private prompt".into(), image_ids: Vec::new(), retry_of: None }
    }

    #[test]
    fn image_intentions_are_bound_to_original_bytes_and_order() {
        let id = Uuid::new_v4().to_string();
        register(&View { id:id.clone(), project_id:"p".into(), room_id:"r".into(), ..Default::default() },"root").unwrap();
        let mut item = request(&id,0);
        assert_eq!(item.fingerprint(), digest(&item.message));
        item.image_ids = vec![digest("first"),digest("second")];
        assert!(claim(&item,"p","r",1).unwrap().1);
        assert!(!claim(&item,"p","r",1).unwrap().1);
        item.image_ids.reverse();
        assert!(claim(&item,"p","r",1).is_err());
        item.image_ids.clear();
        assert!(claim(&item,"p","r",1).is_err());
    }

    #[test]
    fn preflight_rejection_retains_only_a_safe_disposition() {
        let id = Uuid::new_v4().to_string();
        register(&View { id:id.clone(), project_id:"p".into(), room_id:"r".into(), ..Default::default() },"root").unwrap();
        let mut origin = request(&id, 1);
        origin.image_ids = vec![digest("a")];
        let (mut record, first) = claim(&origin, "p", "r", 1).unwrap();
        assert!(first);
        record.status = "failed".into();
        record.image_not_sent = true;
        record.error = "sensitive client detail".into();
        update(&record).unwrap();
        let stored = receipt(&id, "p", "r", &origin.message_id).unwrap();
        assert!(stored.image_not_sent && stored.error.contains("未发送图片"));
        assert!(!stored.error.contains("sensitive"));
        assert!(!claim(&origin, "p", "r", 1).unwrap().1);
    }

    #[test]
    fn transaction_elects_one_owner_and_survives_eviction_and_replays() {
        let id = Uuid::new_v4().to_string();
        let v = View { id:id.clone(), project_id:"p".into(), room_id:"r".into(), ..Default::default() };
        register(&v,"root").unwrap();
        let origin = request(&id,0);
        let owned: Vec<_> = (0..16).map(|_| {
            let next = origin.clone();
            std::thread::spawn(move || claim(&next,"p","r",1).unwrap().1)
        }).collect();
        assert_eq!(owned.into_iter().map(|t|t.join().unwrap() as usize).sum::<usize>(),1);
        let mut first = receipt(&id,"p","r",&origin.message_id).unwrap();
        first.status = "applied".into();
        first.guidance = "queued".into();
        update(&first).unwrap();
        for n in 1..=55 { assert!(claim(&request(&id,n),"p","r",2).unwrap().1); }
        let (same,owned) = claim(&origin,"p","r",3).unwrap();
        assert!(!owned && same.status=="applied" && same.sent_at==77);
        let mut conflict = origin.clone();
        conflict.message.push('!');
        assert!(claim(&conflict,"p","r",1).is_err());
        assert!(claim(&origin,"p","q",1).is_err());
        let mut retry = request(&id,56);
        retry.retry_of = Some(first.id.clone());
        assert!(claim(&retry,"p","r",1).is_err());
        let mut failed = receipt(&id,"p","r",&request(&id,1).message_id).unwrap();
        failed.status = "failed".into();
        update(&failed).unwrap();
        retry.retry_of = Some(failed.id);
        assert!(claim(&retry,"p","r",1).unwrap().1);
        first.guidance = "adopted".into();
        assert_eq!(update(&first).unwrap().guidance,"adopted");
        first.status = "stopped".into();
        assert_eq!(update(&first).unwrap().status,"applied");
    }

    #[test]
    fn a_corrupt_receipt_never_becomes_a_new_send_or_another_runs_success() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        db.execute("INSERT INTO flow_runs(id,scope,root) VALUES('original',?1,'root')",
            [scope("p","r").unwrap()]).unwrap();
        let origin = request("original",0);
        let (first, _) = claim_in(&db,&origin,"p","r",1,false).unwrap();
        for sample in 0..6 {
            let mut broken = first.clone();
            match sample {
                0 => broken.id = "another-intent".into(),
                1 => broken.run_id = "other-run".into(),
                2 => broken.sent_at = 0,
                3 => broken.status = "typo".into(),
                4 => broken.successor = Some("unrelated-plan".into()),
                _ => {}
            }
            let raw = if sample == 5 { "{".into() } else { serde_json::to_string(&broken).unwrap() };
            db.execute("UPDATE flow_receipts SET receipt=?1 WHERE id=?2",params![raw,origin.message_id]).unwrap();
            assert!(read(&db, &origin.message_id).is_err(), "case {sample}");
            assert!(claim_in(&db,&origin,"p","r",1,false).is_err());
        }
    }

    #[test]
    fn full_storage_refuses_a_new_claim_and_preserves_unresolved_evidence() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("limited.db");
        let mut db = Connection::open(&file).unwrap();
        init(&db).unwrap();
        db.execute("INSERT INTO flow_runs(id,scope,root) VALUES('original',?1,'root')",
            [scope("p","r").unwrap()]).unwrap();
        let initial = request("original",0);
        claim_in(&db,&initial,"p","r",1,false).unwrap();
        let pages:i64 = db.query_row("PRAGMA page_count",[], |r| r.get(0)).unwrap();
        let limit:i64 = db.query_row(&format!("PRAGMA max_page_count={pages}"),[], |r| r.get(0)).unwrap();
        assert_eq!(limit,pages);
        let rejected = (1..1024).find_map(|i| {
            let origin = request("original",i);
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
            let r = claim_in(&tx,&origin,"p","r",1,false).and_then(|_| tx.commit().map_err(db_error));
            r.err().map(|msg| (origin,msg))
        }).expect("a fixed-size database should run out of pages");
        assert!(rejected.1.contains("已停止投递"));
        drop(db);
        let db = Connection::open(&file).unwrap();
        init(&db).unwrap();
        assert!(read(&db,&rejected.0.message_id).unwrap().is_none());
        let (original, owns) = claim_in(&db,&initial,"p","r",2,false).unwrap();
        assert!(!owns);
        assert_eq!(original.status, "queued");
    }

    #[test]
    fn reopen_receipt_database_keeps_ambiguous_intentions_and_no_prompt() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("local.db");
        let origin = request("original",0);
        {
            let db = Connection::open(&file).unwrap();
            init(&db).unwrap();
            db.execute("INSERT INTO flow_runs(id,scope,root) VALUES('original',?1,'root')",
                [scope("p","r").unwrap()]).unwrap();
            assert!(claim_in(&db,&origin,"p","r",1,false).unwrap().1);
            db.execute("UPDATE flow_receipts SET owner='other-process'",[]).unwrap();
        }
        let db = Connection::open(&file).unwrap();
        init(&db).unwrap();
        let (old,again) = claim_in(&db,&origin,"p","r",1,false).unwrap();
        assert!(!again && old.status=="unknown");
        assert!(!String::from_utf8_lossy(&std::fs::read(file).unwrap()).contains(&origin.message));
    }
}
