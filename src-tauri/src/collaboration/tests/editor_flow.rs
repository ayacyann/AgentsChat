//! End-to-end through the real scheduler, with an isolated loopback model.
use super::*;

fn pass(text: &str, paths: &[&str]) -> Value {
    let line = text
        .lines()
        .find_map(|l| l.strip_prefix("本轮已确认标准与证据 "))
        .unwrap();
    let scope: Value = serde_json::from_str(line).unwrap();
    json!({"summary":"独立核对通过","decision":"pass","taskIds":[],
        "paths":paths,"evidenceRefs":scope["allowedEvidenceRefs"],"unverified":[]})
}

#[test]
fn all_checking_stages_see_the_same_complete_comparison_without_duplicate_candidate() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.permission = Access::Write;
    s.test = "static".into();
    let mut w = Workspace::new(
        dir.path().to_owned(),
        workspace::scan(dir.path(), &[]).unwrap(),
    );
    let before = format!(
        "/* {} */\n.btn {{\n  top: 8px;\n  left: 20px;\n}}\n",
        "中".repeat(12000)
    );
    let after = before.replace("8px", "19px").replace("20px", "31px");
    w.base
        .insert("ui.css".into(), Some(before.as_bytes().to_vec()));
    w.changes.insert("ui.css".into(), art("ui.css", &after));
    let v = View {
        snapshot_id: "CURRENT".into(),
        changes: w.list(),
        ..Default::default()
    };
    for stage in [2, 3, 4] {
        let mut t = task(stage, 2, &[]);
        t.reads = vec!["ui.css".into()];
        let p = worker::context(&s, &t, &w, &v, "").unwrap().text;
        assert!(p.contains("宿主候选快照 CURRENT") && p.contains("本轮全部候选路径"));
        assert!(p.contains("内存候选，宿主未写入磁盘"));
        assert!(p.contains(&format!(
            "改前 {} 字节 / {} 字符，改后候选 {} 字节 / {} 字符",
            before.len(),
            before.chars().count(),
            after.len(),
            after.chars().count()
        )));
        assert!(
            p.contains("共2个差异区间，已全部列出")
                && p.contains("\"8\"→\"19\"")
                && p.contains("\"20\"→\"31\"")
        );
        assert_eq!(p.matches(&before).count(), 1);
        assert_eq!(p.matches(&after).count(), 1);
    }
    let restricted = worker::context(&s, &task(2, 2, &[]), &w, &v, "")
        .unwrap()
        .text;
    assert!(!restricted.contains("top:") && !restricted.contains("\"8\"→\"19\""));
}

#[tokio::test]
async fn split_keep_one_file_repair_then_lead_takeover_with_independent_review() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.max_rollback = 1;
    s.members.push(Member {
        label: "Auditor".into(),
        ..member(0)
    });
    s.stages.insert(0, stage(Kind::Analysis, "现状"));
    let paths = ["one.txt", "two.txt"];
    let body = "sample ".repeat(6000);
    for path in paths {
        fs::write(dir.path().join(path), format!("{body}\nUNIQUE-{path}")).unwrap();
    }
    let tasks = vec![
        task(1, 1, &[]),
        task(2, 2, &paths),
        task(3, 1, &[]),
        task(4, 3, &[]),
        task(5, 1, &[]),
    ];
    let log=endpoint(&mut s,move |calls|{
        let call=calls.last().unwrap();
        let text=&call.text;
        if text.contains("【分段提取】") {return Some(receipt(call,false));}
        let answer=match calls.iter().filter(|r|!r.text.contains("【分段提取】")).count(){
            1=>json!({"summary":"INSPECTED_ONCE"}),
            2=>json!({"summary":"FIRST_OK","edits":[{"path":"one.txt","find":"UNIQUE-one.txt","replace":"ONE_OK"}]}),
            3=>json!({"checkpoint":"blocked","summary":"分段预览无法精确匹配，需补读原文"}),
            4=>json!({"checkpoint":"technical","summary":"仍缺少精确定位"}),
            5=>json!({"summary":"SECOND_OK","edits":[{"path":"two.txt","find":"UNIQUE-two.txt","replace":"TWO_OK"}]}),
            6=>json!({"summary":"静态检查完成"}),
            7=>pass(text,&paths),
            _=>json!({"summary":"完成两个文件"}),
        };
        if text.contains("【宿主传输协议】") {
            return Some(json!({"checks":receipt(call,false)["checks"],"complete":true,"answer":answer}));
        }
        Some(answer)
    }).await;
    let run = Run::restore_plan(s, tasks).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    let trace = v.events.iter().map(|e| e.text.as_str()).collect::<Vec<_>>();
    assert_eq!(v.status, "preview", "{trace:?} {:?}", v.blockers);
    assert_eq!((v.main_takeover, v.rollback_count), (true, 1));
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(v.cells[1].attempt, 3);
    assert!(v.cells[1].output.contains("FIRST_OK"));
    assert!(v.cells[3].review.as_ref().unwrap().independent);
    assert_eq!(
        v.changes.iter().map(|a| a.author).collect::<Vec<_>>(),
        [2, 1]
    );
    {
        let calls = log.lock().unwrap();
        assert_eq!(calls.len(), v.calls as usize);
        assert_eq!(
            calls
                .iter()
                .filter(|r| !r.text.contains("【分段提取】"))
                .count(),
            8
        );
        assert_eq!(calls[4].model, "fixture-lead");
        assert_eq!(calls[6].model, "fixture-auditor");
        assert!(calls[1].text.contains("UNIQUE-one.txt"));
        assert!(calls[2..=4]
            .iter()
            .all(|r| r.text.contains("UNIQUE-two.txt") && !r.text.contains("--- 文件 one.txt")));
    }
    assert!(fs::read_to_string(dir.path().join("one.txt"))
        .unwrap()
        .ends_with("UNIQUE-one.txt"));
    run.commit().unwrap();
    for (path, expected) in paths.into_iter().zip(["ONE_OK", "TWO_OK"]) {
        assert_eq!(
            fs::read_to_string(dir.path().join(path)).unwrap(),
            format!("{body}\n{expected}")
        );
    }
    run.finish("done", "ok");
}

#[tokio::test]
async fn authorized_reads_support_line_selector_and_third_distinct_offset() {
    let (d, mut s, _) = setup();
    s.stages.truncate(1);
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"summary":"locate","read":{"path":"a.txt","line":2}}),
            2 => json!({"summary":"locate","read":{"path":"a.txt","find":"alpha"}}),
            3 => json!({"summary":"locate","read":{"path":"a.txt","offset":2}}),
            _ => json!({"summary":"ok","edits":[{"path":"a.txt","find":"beta","replace":"delta"}]}),
        })
    })
    .await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt"])]).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(log.lock().unwrap().len(), 4);
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "alpha\r\ndelta\r\n"
    );
    run.finish("done", "ok");
}

#[test]
fn ambiguous_location_and_access_requests_do_not_trigger_blind_changes() {
    let (_d, s, mut w) = setup();
    let t = task(1, 2, &["a.txt"]);
    w.freeze(std::slice::from_ref(&t)).unwrap();
    for read in [
        json!({"path":"a.txt","line":0}),
        json!({"path":"a.txt","find":"a"}),
        json!({"path":"a.txt","line":2,"offset":1}),
        json!({"path":"other.txt","line":2}),
    ] {
        assert!(worker::decode(
            &s,
            &t,
            &w,
            &json!({"summary":"read","read":read}).to_string()
        )
        .is_err());
    }
    assert!(!editing::technical("technical", "未授权，无法补读"));
    assert!(!editing::technical("blocked", "需求冲突，请用户选择主色"));
    assert!(!editing::technical("technical", "缺少原文，禁止读取该文件"));
    assert!(!editing::technical(
        "technical",
        "Permission Denied: missing source excerpt"
    ));
    assert!(w.changes.is_empty());
}

async fn instruction(v: &View, id: &str, text: &str) -> View {
    flow_message(
        v.id.clone(),
        text.into(),
        now(),
        id.into(),
        v.project_id.clone(),
        v.room_id.clone(),
        None,
        None,
    )
    .await
    .unwrap()
}

async fn wait_for_stage_end(run: &Arc<Run>) -> View {
    tokio::time::timeout(std::time::Duration::from_secs(20), async {
        loop {
            let v = run.public_snapshot();
            if v.status != "working" {
                return v;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn explicit_continue_restarts_failed_task_once_without_replaying_sibling() {
    let (dir, mut s, _) = setup();
    s.repair = false;
    s.stages.insert(0, stage(Kind::Analysis, "定位"));
    let log=endpoint(&mut s,|calls|Some(match calls.len(){
        1=>json!({"summary":"READ_ONCE"}),
        2=>json!({"checkpoint":"technical","summary":"需要补读目标文件定位"}),
        _=> json!({"summary":"done","edits":[{"path":"a.txt","find":"alpha","replace":"resumed"}]})
    })).await;
    let run = Run::restore_plan(s, vec![task(1, 1, &[]), task(2, 2, &["a.txt"])]).unwrap();
    register(&run).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "needsAction");
    assert_eq!(v.failures[0].kind, FailureKind::Technical);
    let id = uuid::Uuid::new_v4().to_string();
    let message = "请继续执行，将 a.txt 里的 alpha 换成 resumed。另需打包新版。";
    let started = instruction(&v, &id, message).await;
    assert_eq!(
        started.append_messages[0].execution, "resumed",
        "{}",
        started.append_messages[0].notice
    );
    let v = wait_for_stage_end(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.append_messages[0].guidance, "adopted");
    assert!(v.append_messages[0].incremental);
    let replay = instruction(&v, &id, message).await;
    assert_eq!(replay.append_messages.len(), 1);
    assert_eq!(replay.cells[0].attempt, 1);
    assert_eq!(replay.cells[1].attempt, 2);
    assert_eq!(
        replay
            .conversation
            .iter()
            .filter(|t| t.message_id == id)
            .count(),
        1
    );
    let held = instruction(&v, &uuid::Uuid::new_v4().to_string(), "继续执行").await;
    assert_eq!(held.append_messages[1].execution, "approval");
    assert_eq!(held.status, "preview");
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "resumed\r\nbeta\r\n"
    );
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[2].text.contains("换成 resumed"));
    run.finish("done", "ok");
}

#[tokio::test]
async fn continue_after_pause_releases_original_scheduler_no_extra_dispatch() {
    let (dir, mut s, _) = setup();
    let log = endpoint(&mut s, |_| {
        Some(
            json!({"summary":"done","edits":[{"path":"a.txt","find":"beta","replace":"unpaused"}]}),
        )
    })
    .await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt"])]).unwrap();
    register(&run).unwrap();
    run.decide(None).unwrap();
    let before = run.snapshot();
    let paused = flow_action(before.id, before.version, "pause".into(), None, None, None)
        .await
        .unwrap();
    run.start(None);
    assert_eq!(paused.status, "paused");
    let started = instruction(
        &paused,
        &uuid::Uuid::new_v4().to_string(),
        "继续执行，修改 a.txt 里 beta 为 unpaused",
    )
    .await;
    assert_eq!(started.append_messages[0].execution, "resumed");
    assert!(!started.append_messages[0].incremental);
    let v = wait_for_stage_end(&run).await;
    assert_eq!(v.status, "preview", "{}", v.message);
    assert_eq!(log.lock().unwrap().len(), 1);
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "alpha\r\nunpaused\r\n"
    );
    run.finish("done", "ok");
}

#[tokio::test]
async fn unknown_delivery_is_not_replayed_by_a_continue_message() {
    let (_d, mut s, _) = setup();
    let log = endpoint(&mut s, |_| None).await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt"])]).unwrap();
    register(&run).unwrap();
    run.decide(None).unwrap();
    let before = execute(&run).await;
    assert_eq!(before.status, "needsAction");
    assert_eq!(before.failures[0].kind, FailureKind::Unknown);
    let after = instruction(&before, &uuid::Uuid::new_v4().to_string(), "继续执行").await;
    assert_eq!(after.status, "needsAction");
    assert_eq!(after.append_messages[0].execution, "blocked");
    assert_eq!(log.lock().unwrap().len(), 1);
    run.finish("cancelled", "stop");
}

#[tokio::test]
async fn lead_decision_reassigns_only_approved_member_and_spends_budget() {
    let (dir, mut s, _) = setup();
    s.max_rollback = 1;
    s.members.push(Member {
        label: "Other".into(),
        ..member(0)
    });
    let log=endpoint(&mut s,|calls|Some(match calls.len(){
        1=>json!({"checkpoint":"blocked","summary":"需要负责人判断是否改派另一位实现者"}),
        2=>json!({"decisions":[{"task":1,"action":"reassign","guidance":"按原目标编辑当前候选","model":3}]}),
        _=>json!({"summary":"implemented","edits":[{"path":"a.txt","find":"beta","replace":"updated"}]})
    })).await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt"])]).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.rollback_count, 1);
    assert_eq!(v.cells[0].approved_member, Some(2));
    assert_eq!(v.cells[0].task.model, 3);
    assert_eq!(v.changes[0].author, 3);
    assert_eq!(
        log.lock()
            .unwrap()
            .iter()
            .map(|c| c.model.as_str())
            .collect::<Vec<_>>(),
        ["fixture-writer", "fixture-lead", "fixture-auditor"]
    );
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "alpha\r\nupdated\r\n"
    );
    run.finish("done", "ok");
}

#[tokio::test]
async fn lead_can_stop_at_a_real_business_decision_without_looping_or_changing_scope() {
    let (_dir, mut s, _) = setup();
    let log = endpoint(&mut s, |calls| {
        Some(if calls.len() == 1 {
            json!({"checkpoint":"blocked","summary":"需求冲突，请用户选择颜色"})
        } else {
            json!({"decisions":[{"task":1,"action":"clarify","guidance":"请用户选择红色或绿色"}]})
        })
    })
    .await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt"])]).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "needsAction", "{}", v.message);
    assert_eq!(v.failures[0].kind, FailureKind::Clarify);
    assert_eq!(v.rollback_count, 0);
    assert!(v.changes.is_empty());
    assert_eq!(log.lock().unwrap().len(), 2);
    run.finish("cancelled", "stop");
}

#[tokio::test]
async fn valid_small_sibling_is_retained_and_only_exact_patch_can_land() {
    let (dir, mut s, _) = setup();
    fs::write(dir.path().join("b.txt"), "second_original=blue\n").unwrap();
    let log=endpoint(&mut s,|calls|Some(match calls.len(){
        1=>json!({"summary":"first partial","edits":[{"path":"a.txt","find":"alpha","replace":"landed"},
            {"path":"b.txt","find":"second_original=PINK","replace":"NEVER"}]}),
        2=>json!({"summary":"request correction","edits":[{"path":"b.txt","find":"second_original = blue","replace":"NEVER"}]}),
        _=>json!({"summary":"fixed","edits":[{"path":"b.txt","find":"second_original=blue","replace":"second_original=green"}]})
    })).await;
    let run = Run::restore_plan(s, vec![task(1, 2, &["a.txt", "b.txt"])]).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(v.cells[0].corrections, 1);
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[1..]
        .iter()
        .all(|c| !c.text.contains("--- 文件 a.txt")));
    assert!(calls[2].text.contains("字符 0 起的参考原文"));
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "landed\r\nbeta\r\n"
    );
    assert_eq!(
        fs::read_to_string(dir.path().join("b.txt")).unwrap(),
        "second_original=green\n"
    );
    run.finish("done", "ok");
}

#[tokio::test]
async fn repairing_an_unstaged_second_writer_preserves_the_first_writer_candidate() {
    let (dir, mut s, _) = setup();
    s.max_rollback = 1;
    s.stages.push(stage(Kind::Build, "继续编辑"));
    let log=endpoint(&mut s,|calls|Some(match calls.len(){
        1=>json!({"summary":"first","edits":[{"path":"a.txt","find":"alpha","replace":"first_edit"}]}),
        2=>json!({"checkpoint":"technical","summary":"需提供上游候选原文"}),
        _=>json!({"summary":"second","edits":[{"path":"a.txt","find":"first_edit","replace":"second_edit"}]})
    })).await;
    let run = Run::restore_plan(s, vec![task(1, 1, &["a.txt"]), task(2, 2, &["a.txt"])]).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(v.cells[1].attempt, 2);
    assert_eq!(log.lock().unwrap().len(), 3);
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "second_edit\r\nbeta\r\n"
    );
    run.finish("done", "ok");
}

#[tokio::test]
async fn later_independent_review_and_summary_use_adopted_user_instruction() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"summary":"created","files":[{"path":"first.txt","content":"result"}]}),
            2 => json!({"summary":"checked"}),
            3 => pass(&calls.last().unwrap().text, &["first.txt"]),
            _ => json!({"summary":"finished"}),
        })
    })
    .await;
    let tasks = vec![
        task(1, 2, &["first.txt"]),
        task(2, 1, &[]),
        task(3, 1, &[]),
        task(4, 1, &[]),
    ];
    let run = Run::restore_plan(s, tasks).unwrap();
    register(&run).unwrap();
    run.decide(None).unwrap();
    let v = run.snapshot();
    let resumed = instruction(
        &v,
        &uuid::Uuid::new_v4().to_string(),
        "继续执行，遵守计划范围。验收编号 SW-105",
    )
    .await;
    assert_eq!(resumed.append_messages[0].execution, "running");
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 4);
    for c in calls.iter() {
        assert!(c.text.contains("SW-105"), "{}", c.model);
    }
    run.finish("cancelled", "ok");
}

#[tokio::test]
async fn lead_takes_unfinished_work_but_cannot_independently_approve_own_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.max_rollback = 0;
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"checkpoint":"technical","summary":"技术问题导致无法构造完整文件"}),
            2 => {
                json!({"summary":"created","files":[{"path":"take.txt","content":"owned by lead"}]})
            }
            3 => json!({"summary":"checked"}),
            4 => pass(&calls.last().unwrap().text, &["take.txt"]),
            _ => json!({"summary":"finished"}),
        })
    })
    .await;
    let tasks = vec![
        task(1, 2, &["take.txt"]),
        task(2, 2, &[]),
        task(3, 1, &[]),
        task(4, 1, &[]),
    ];
    let run = Run::restore_plan(s, tasks).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert!(v.main_takeover && v.cells[2].review.as_ref().unwrap().independent);
    assert_eq!(v.changes[0].author, 1);
    assert_eq!(
        log.lock()
            .unwrap()
            .iter()
            .map(|c| c.model.as_str())
            .collect::<Vec<_>>(),
        [
            "fixture-writer",
            "fixture-lead",
            "fixture-lead",
            "fixture-writer",
            "fixture-lead"
        ]
    );
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("take.txt")).unwrap(),
        "owned by lead"
    );
    run.finish("done", "ok");
}

#[tokio::test]
async fn automatic_reviewer_selection_skips_the_replaced_writer_of_the_same_path() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.max_rollback = 0;
    s.members.push(Member {
        label: "Third".into(),
        ..member(0)
    });
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 | 4 => {
                json!({"summary":"new candidate","files":[{"path":"check.txt","content":"sample"}]})
            }
            2 | 5 => json!({"summary":"static checks"}),
            3 => json!({"summary":"check.txt 需要返工","approved":false}),
            6 => pass(&calls.last().unwrap().text, &["check.txt"]),
            _ => json!({"summary":"reviewed"}),
        })
    })
    .await;
    let tasks = vec![
        task(1, 2, &["check.txt"]),
        task(2, 2, &[]),
        task(3, 2, &[]),
        task(4, 1, &[]),
    ];
    let run = Run::restore_plan(s, tasks).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert!(v.main_takeover && v.cells[2].review.as_ref().unwrap().independent);
    assert_eq!(v.changes[0].author, 1);
    assert_eq!(v.cells[2].task.model, 3);
    assert_eq!(log.lock().unwrap()[5].model, "fixture-auditor");
    assert!(!dir.path().join("check.txt").exists());
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("check.txt")).unwrap(),
        "sample"
    );
    run.finish("done", "ok");
}
