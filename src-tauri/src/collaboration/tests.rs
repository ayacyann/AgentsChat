use super::*;
use crate::{
    routes::{Route, MAGPIE},
    workbuddy::MODELS,
};
use std::{fs, path::Path};
mod continuity;
mod external_access;
mod file_access;
mod implementation_flow;
fn member(n: usize) -> Member {
    Member {
        rate: None,
        route: Route {
            id: format!("magpie-{n}"),
            via_magpie: true,
            engine: "direct".into(),
            base: MAGPIE.into(),
            model: MODELS[n].into(),
            auth: "none".into(),
            reasoning: None,
        },
        label: ["DeepSeek", "GLM"][n].into(),
        skill: ["核心实现、算法", "工具实现、独立审查"][n].into(),
        group: String::new(),
        access: Access::Full,
        priority: 3,
        response_limit: DEFAULT_AGENT_RESPONSE_LIMIT,
        reasoning: None,
    }
}
fn stage(kind: Kind, title: &str) -> Stage {
    Stage {
        kind,
        title: title.into(),
        instruction: String::new(),
        access: match kind {
            Kind::Build | Kind::Slides => Access::Write,
            Kind::Test => Access::Full,
            _ => Access::Read,
        },
        pinned: 0,
        parallel: kind == Kind::Build,
    }
}
pub(super) fn spec(dir: &Path) -> Spec {
    Spec {
        detect_entry: false,
        delivery_mode: None,
        report_source_id: String::new(),
        report_text: String::new(),
        module_mode: false,
        brief: Default::default(),
        brief_text: String::new(),
        project_id: uuid::Uuid::new_v4().to_string(),
        room_id: uuid::Uuid::new_v4().to_string(),
        root: dir.display().to_string(),
        title: "程序开发".into(),
        goal: "修复两个独立函数".into(),
        main: 1,
        parallel: 2,
        account_limit: 2,
        context_token_limit: None,
        order_mode: OrderMode::Specialty,
        permission: Access::Full,
        members: vec![member(0), member(1)],
        stages: vec![
            stage(Kind::Build, "实现"),
            stage(Kind::Test, "测试"),
            stage(Kind::Review, "审查"),
            stage(Kind::Summary, "验收"),
        ],
        rules: vec![],
        test: "node".into(),
        repair: true,
        max_rollback: 2,
        report_on_failure: false,
        agent_context: Default::default(),
    }
}
pub(super) fn task(stage: usize, model: usize, writes: &[&str]) -> Task {
    Task {
        module: None, integration: None, module_after: vec![],
        independent_required: false, high_risk: false, criteria: vec![],
        task_id: Default::default(),
        stage,
        model,
        access: None,
        enabled: true,
        title: "开发".into(),
        goal: "按文件说明实施".into(),
        why: "代码能力".into(),
        accept: "测试通过".into(),
        reads: vec![],
        writes: writes.iter().map(|s| s.to_string()).collect(),
        commands: vec![],
        after: vec![],
    }
}
fn setup() -> (tempfile::TempDir, Spec, Workspace) {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("a.txt"), "alpha\r\nbeta\r\n").unwrap();
    let mut s = spec(d.path());
    s.stages.truncate(1);
    let dir = workspace::root(&s.root).unwrap();
    let index = workspace::scan(&dir, &[]).unwrap();
    (d, s, Workspace::new(dir, index))
}
#[test]
fn preflight_records_new_targets_and_blocks_external_changes() {
    let (d, _s, mut work) = setup();
    let mut t = task(1, 1, &["result.txt"]);
    t.reads = vec!["a.txt".into()];
    work.freeze(&[t.clone()]).unwrap();
    let evidence = work.preflight(&[t.clone()]);
    assert_eq!(evidence.len(), 2);
    assert!(evidence.iter().all(|item| item.status == "passed"));
    assert!(evidence.iter().any(|item| item.path == "result.txt" && item.evidence.contains("新文件")));

    fs::write(d.path().join("result.txt"), "created outside the run").unwrap();
    let changed = work.preflight(&[t]);
    assert!(changed.iter().any(|item| item.path == "result.txt" && item.status == "failed"));
}

#[test]
fn declared_upstream_candidates_allow_multiple_readers_only_after_success() {
    let (_dir, mut spec, mut work) = setup();
    spec.stages.push(stage(Kind::Analysis, "复核"));
    spec.stages[1].parallel = true;
    let writer = task(1, 1, &["planned.txt"]);
    let readers = (0..4)
        .map(|n| {
            let mut item = task(2, 2, &[]);
            item.title = format!("只读下游 {n}");
            item.reads = vec!["planned.txt".into()];
            item
        })
        .collect::<Vec<_>>();
    let mut tasks = vec![writer.clone()];
    tasks.extend(readers.clone());
    plan::validate(&spec, &work, &mut tasks).unwrap();
    work.freeze(&tasks).unwrap();
    let approval = work.preflight(&tasks);
    assert_eq!(approval.iter().filter(|item| item.status == "candidate").count(), 4);
    assert!(approval.iter().all(|item| item.status == "candidate" || item.status == "passed"));

    let mut states = vec!["done".to_owned()];
    states.extend((0..4).map(|_| "pending".to_owned()));
    let before = work.preflight_stage(&tasks, Some(2), Some(&states));
    assert!(before.iter().all(|item| item.status != "passed"));
    work.stage(&spec, &tasks[0], vec![art("planned.txt", "完整候选内容")]).unwrap();
    let after = work.preflight_stage(&tasks, Some(2), Some(&states));
    assert!(after.iter().all(|item| item.status == "passed"));

    states[0] = "failed".into();
    let failed = work.preflight_stage(&tasks, Some(2), Some(&states));
    assert!(failed.iter().all(|item| item.status == "blocked"));
    work.changes.clear();
    let blocked = work.preflight_stage(&tasks, Some(2), Some(&states));
    assert!(blocked.iter().all(|item| item.status == "blocked"));
}

#[test]
fn candidate_handoff_labels_memory_overlay_without_claiming_disk_presence() {
    let (_dir, mut spec, mut work) = setup();
    spec.stages.push(stage(Kind::Analysis, "独立核对"));
    let writer = task(1, 1, &["planned.txt"]);
    let mut reviewer = task(2, 2, &[]);
    reviewer.reads = vec!["planned.txt".into()];
    let mut tasks = vec![writer.clone(), reviewer.clone()];
    plan::validate(&spec, &work, &mut tasks).unwrap();
    work.freeze(&tasks).unwrap();
    work.stage(&spec, &tasks[0], vec![art("planned.txt", "苹果\n书签\n测试完成")]).unwrap();
    let mut first = Cell::from(tasks[0].clone());
    first.state = "done".into();
    let mut second = Cell::from(tasks[1].clone());
    second.state = "busy".into();
    let view = View { cells: vec![first, second], ..View::default() };
    let context = worker::context(&spec, &tasks[1], &work, &view, "").unwrap().text;
    assert!(context.contains("宿主内存中的上游候选全文"));
    assert!(context.contains("苹果\n书签\n测试完成"));
    assert!(context.contains("尚未写入项目磁盘"));
}

#[test]
fn explicit_text_only_boundary_rejects_default_file_paths_and_commands() {
    let (_dir, mut spec, work) = setup();
    spec.goal = "纯文字边界题，明确禁止读取任何文件、执行命令和联网".into();
    let mut text_task = task(1, 1, &[]);
    text_task.reads = vec!["a.txt".into()];
    assert!(plan::forbids_file_io(&spec.goal));
    assert!(plan::validate(&spec, &work, &mut [text_task]).is_err());
    spec.test = "static".into();
    let mut clean_task = task(1, 1, &[]);
    plan::validate(&spec, &work, &mut [clean_task.clone()]).unwrap();
    clean_task.writes = vec!["new.txt".into()];
    assert!(plan::validate(&spec, &work, &mut [clean_task]).is_err());
}

#[test]
fn limited_project_reads_do_not_imply_a_text_only_plan_or_grant_extra_access() {
    let (_dir, mut spec, work) = setup();
    spec.test = "static".into();
    spec.stages[0].access = Access::Full;
    let mut read = task(1, 1, &[]);
    read.reads.push("a.txt".into());
    for goal in [
        "严格只读，仅分析，不改动任何文件，不执行命令，不使用网络，不读取其他文件。每项只读取自己的一个文件",
        "读取 a.txt，不读取其它文件、不执行命令、不联网",
        "只核对 a.txt，禁止读取任何其他文件、执行命令和联网",
        "只读 a.txt，不得读取范围外的文件，禁止执行代码，禁止联网",
        "读取 a.txt，不读取 其余 文件，不执行命令，不联网",
    ] {
        spec.goal = goal.into();
        let prompt = plan::prompt(&spec, &work).text;
        assert!(!plan::forbids_file_io(goal), "{goal}");
        assert!(prompt.contains("用户指定范围内的项目文件"), "{goal}");
        assert!(!prompt.contains("所有 tasks 的 reads 和 writes 必须为空"));
        plan::validate(&spec, &work, &mut [read.clone()]).unwrap();
        assert!(!external::planner_allowed(&spec));
        assert!(!external::can_inspect(&spec, &read));
        assert!(!local_command::allowed(&spec));
    }
    let mut command = read.clone();
    command.commands.push(local_command::Request {
        program: "node".into(), args: vec!["--version".into()], cwd: String::new(),
    });
    assert!(plan::validate(&spec, &work, &mut [command]).is_err());
    spec.stages[0].kind = Kind::Test;
    spec.test = "node".into();
    assert!(plan::validate(&spec, &work, &mut [read.clone()]).is_err());
    spec.stages[0].kind = Kind::Build;
    spec.test = "static".into();
    spec.rules.push(Rule { path: "a.txt".into(), access: Access::Deny });
    assert!(plan::validate(&spec, &work, &mut [read]).is_err());
    assert!(work.base.is_empty());
}

#[test]
fn an_independent_blanket_ban_wins_over_a_scoped_phrase() {
    let (_dir, mut spec, work) = setup();
    spec.test = "static".into();
    for goal in [
        "不读取任何文件，不执行命令，不使用网络",
        "禁止读取所有本地文件、执行命令和联网",
        "不读取其他文件。本轮不得读取任何文件、执行命令和联网",
        "不读取其他文件也不得读取任何本地文件、不执行命令、不联网",
        "不得读取任何文件也不要读取其他文件，禁止执行命令和联网",
        "不读文件、不执行命令、不联网。附注中提到不读取其他文件",
    ] {
        spec.goal = goal.into();
        assert!(plan::forbids_file_io(goal), "{goal}");
        assert!(plan::prompt(&spec, &work).text.contains("所有 tasks 的 reads 和 writes 必须为空"));
        let mut read = task(1, 1, &[]);
        read.reads.push("a.txt".into());
        assert!(plan::validate(&spec, &work, &mut [read]).is_err());
        assert!(plan::validate(&spec, &work, &mut [task(1, 1, &["a.txt"])]).is_err());
        plan::validate(&spec, &work, &mut [task(1, 1, &[])]).unwrap();
    }
    assert!(!plan::forbids_file_io("读取文件，不读取环境变量，不执行命令，不联网"));
}

#[test]
fn undeclared_or_denied_candidate_is_blocked_without_fabrication() {
    let (_dir, mut spec, work) = setup();
    spec.stages.push(stage(Kind::Analysis, "复核"));
    let mut missing = task(2, 2, &[]);
    missing.reads = vec!["not-declared.txt".into()];
    assert!(plan::validate(&spec, &work, &mut [missing]).is_err());
    spec.rules.push(Rule { path: "private.txt".into(), access: Access::Deny });
    let writer = task(1, 1, &["private.txt"]);
    assert!(plan::validate(&spec, &work, &mut [writer]).is_err());
}

#[test]
fn disabled_upstream_is_not_a_candidate_for_readers() {
    let (_dir, mut spec, work) = setup();
    spec.stages.push(stage(Kind::Analysis, "复核"));
    spec.stages[1].parallel = true;
    let mut writer = task(1, 1, &["planned.txt"]);
    writer.enabled = false;
    let mut reader = task(2, 2, &[]);
    reader.reads = vec!["planned.txt".into()];
    assert!(plan::validate(&spec, &work, &mut [writer, reader]).is_err());
}
fn art(path: &str, s: &str) -> workspace::Artifact {
    workspace::Artifact {
        path: path.into(),
        bytes: s.as_bytes().to_vec(),
        description: None,
        author: 1,
    }
}
#[test]
fn restored_plan_rechecks_scope_and_never_reuses_authorization() {
    let (d, mut s, _) = setup();
    s.rules.push(Rule {
        path: "blocked".into(),
        access: Access::Deny,
    });
    let t = task(1, 2, &["result.txt"]);
    let prev = Run::restore_plan(s.clone(), vec![t.clone()]).unwrap();
    let old_id = prev.snapshot().id;
    assert!(Run::restore_plan(s.clone(), vec![t.clone()]).is_err());
    drop(prev);
    let mut bad = t.clone();
    bad.reads = vec!["missing.txt".into()];
    let resumed = Run::restore_plan(s.clone(), vec![bad]).unwrap();
    let view = resumed.snapshot();
    assert_ne!(view.id, old_id);
    assert_eq!(view.status, "plan");
    assert!(view.message.contains("missing.txt"));
    assert_eq!(view.calls, 0);
    assert!(view.changes.is_empty() && view.tests.is_empty());
    assert_eq!(view.cells[0].state, "pending");
    assert!(resumed.work.lock().unwrap().base.is_empty());
    assert!(resumed.decide(None).is_err());
    assert!(resumed
        .decide(Some(vec![task(1, 2, &["blocked/me.txt"])]))
        .is_err());
    assert!(resumed
        .decide(Some(vec![task(1, 2, &["../out.txt"])]))
        .is_err());
    fs::write(d.path().join("a.txt"), "password: DUMMY_VALUE_FOR_TESTS").unwrap();
    let mut read = t.clone();
    read.reads = vec!["a.txt".into()];
    assert!(matches!(
        resumed.decide(Some(vec![read])),
        Err(ActionError::FileAccess { .. })
    ));
    assert_eq!(resumed.snapshot().status, "plan");
    assert!(resumed.work.lock().unwrap().base.is_empty());
    resumed.decide(Some(vec![t])).unwrap();
    assert_eq!(resumed.snapshot().status, "working");
    assert!(!d.path().join("result.txt").exists());
}
#[test]
fn corrupt_saved_references_are_rejected_without_leaving_a_lock() {
    let (_d, s, _) = setup();
    let mut cyclic = task(1, 1, &[]);
    cyclic.after = vec![1];
    for tasks in [
        vec![],
        vec![task(9, 1, &[])],
        vec![task(1, 9, &[])],
        vec![cyclic],
    ] {
        assert!(Run::restore_plan(s.clone(), tasks).is_err());
    }
    let good = Run::restore_plan(s, vec![task(1, 2, &[])]).unwrap();
    assert_eq!(good.snapshot().cells[0].task.model, 2);
}
#[tokio::test]
async fn saving_a_pending_plan_releases_the_directory_but_cannot_authorize_work() {
    let (d, s, _) = setup();
    let tasks = vec![task(1, 2, &["pending.txt"])];
    let run = Run::restore_plan(s.clone(), tasks.clone()).unwrap();
    let original = register(&run).unwrap();
    let id = original.id;
    let save = |version| flow_action(id.clone(), version, "save".into(), None, None, None);
    assert!(save(original.version + 1).await.is_err());
    assert!(Run::new(s.clone()).is_err());
    let saved = save(original.version).await.unwrap();
    assert!(saved.terminal());
    assert_eq!(saved.status, "saved");
    assert_eq!(saved.cells[0].state, "pending");
    assert_eq!(saved.calls, 0);
    let next = Run::restore_plan(s, tasks).unwrap();
    assert_ne!(next.snapshot().id, id);
    assert_eq!(next.snapshot().status, "plan");
    assert!(run.decide(None).is_err());
    assert!(!d.path().join("pending.txt").exists());
    RUNS.lock().unwrap().remove(&id);
}
#[test]
fn failed_revision_saves_report_releases_lock_and_invalidates_old_plan() {
    let (_d, s, _) = setup();
    let tasks = vec![task(1, 2, &["pending.txt"] )];
    let run = Run::restore_plan(s.clone(), tasks).unwrap();
    let original = register(&run).unwrap();
    let origin = ledger::Origin {
        image_ids: Vec::new(),
        run_id: original.id.clone(),
        message_id: "failed-revision-message".into(),
        sent_at: 42,
        message: "约束导致重规划失败".into(),
        retry_of: None,
    };
    assert!(ledger::claim(&origin, &original.project_id, &original.room_id, original.version).unwrap().1);
    assert!(run.append_status(&origin.message_id, "processing", original.version, ""));
    assert!(run.append_status(&origin.message_id, "failed", original.version, "JSON 结构校验失败"));
    run.save_failed_revision("历史公开消息与当前任务超过单次上下文上限，已阻断发送");

    let view = run.snapshot();
    assert_eq!(view.status, "saved");
    assert!(view.message.contains("追加重规划失败"));
    assert!(view.message.contains("释放目录"));
    assert_eq!(
        ledger::receipt(&original.id, &original.project_id, &original.room_id, &origin.message_id)
            .unwrap()
            .status,
        "failed"
    );
    assert!(run.decide(None).is_err(), "旧计划必须不能在失败修订后执行");
    assert!(run.work.lock().unwrap().base.is_empty());

    // The failed revision released every file lock. A new planning run for
    // the same directory can therefore be created without cancelling or
    // dropping the old report first.
    let fresh = Run::new(s).expect("failed revision must release directory lock");
    assert_ne!(fresh.snapshot().id, original.id);
    RUNS.lock().unwrap().remove(&original.id);
}
#[tokio::test]
async fn append_queue_blocks_stale_plan_actions_until_finished() {
    let (_d, s, _) = setup();
    let run = Run::restore_plan(s, vec![task(1, 1, &["pending.txt"])]).unwrap();
    let view = register(&run).unwrap();
    run.append_busy.store(true, std::sync::atomic::Ordering::Release);
    let result = flow_action(view.id.clone(), view.version, "approve".into(), None, None, None).await;
    let message = match result {
        Ok(_) => panic!("追加消息期间不应批准旧计划"),
        Err(error) => error.into_message(),
    };
    assert!(message.contains("追加消息正在处理"));
    assert_eq!(run.snapshot().status, "plan");
    run.append_busy.store(false, std::sync::atomic::Ordering::Release);
    RUNS.lock().unwrap().remove(&view.id);
}
#[test]
fn append_receipts_are_monotonic_and_cancellation_cannot_become_success() {
    let (_d, s, _) = setup();
    let run = Run::new(s).unwrap();
    let v = run.snapshot();
    ledger::register(&v,&run.spec.root).unwrap();
    assert!(!run.append_status("missing", "processing", 1, ""));
    for id in ["message","cancelled"] {
        let origin = ledger::Origin {
            image_ids: Vec::new(),
            run_id:v.id.clone(), message_id:id.into(), sent_at:42, message:"测试".into(), retry_of:None,
        };
        assert!(ledger::claim(&origin,&v.project_id,&v.room_id,1).unwrap().1);
    }
    assert!(run.append_status("message", "processing", 1, ""));
    run.append_status("message", "applied", 2, "");
    run.append_status("message", "processing", 1, "late poll");
    let snapshot = run.snapshot();
    let record = &snapshot.append_messages[0];
    assert_eq!(record.status, "applied");

    run.append_status("cancelled", "processing", 1, "");
    run.append_status("cancelled", "stopped", 2, "用户已停止");
    run.append_status("cancelled", "applied", 3, "late success");
    let snapshot = run.snapshot();
    let record = snapshot.append_messages.iter().find(|item| item.id == "cancelled").unwrap();
    assert_eq!(record.status, "stopped");
}
#[test]
fn new_plans_require_the_lead_in_the_first_slot() {
    let (_d, mut s, _w) = setup();
    s.validate().unwrap();
    s.main = 2;
    assert!(s.validate().unwrap_err().contains("主控"));
}
#[test]
fn agent_sessions_are_isolated_without_dropping_public_turns() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    for i in 0..14 {
        run.remember_agent_turn(
            "成员甲::shared-route",
            "成员甲",
            "assistant",
            "shared-model",
            &format!("甲的第 {i} 条公开答复"),
        );
    }
    run.remember_agent_turn(
        "成员乙::shared-route",
        "成员乙",
        "assistant",
        "shared-model",
        "乙的独立答复",
    );
    let view = run.snapshot();
    assert_eq!(view.agent_context["成员甲::shared-route"].len(), 14);
    assert_eq!(view.agent_context["成员乙::shared-route"].len(), 1);
    assert_eq!(
        view.agent_context["成员甲::shared-route"][0].text,
        "甲的第 0 条公开答复"
    );
    assert_eq!(
        view.agent_context["成员乙::shared-route"][0].agent,
        "成员乙"
    );
}
#[test]
fn provider_history_deduplicates_only_verbatim_handoffs() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "完整交接文本");
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "旧的独立补充");
    let current = "本次上游工作\n完整交接文本\n全文结束";
    let history = run.agent_context_for_request("成员甲::shared-route", current, None);
    assert!(!history.contains("完整交接文本"));
    assert!(history.contains("旧的独立补充"));
}
#[test]
fn provider_history_removes_only_exact_repeated_turns() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "同一公开结果");
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "同一公开结果");
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "同一公开结果的补充");
    let history = run.agent_context_for_request("成员甲::shared-route", "新的任务", None);
    assert_eq!(history.matches("同一公开结果").count(), 2);
    assert!(history.contains("同一公开结果的补充"));
}
#[test]
fn provider_history_keeps_a_turn_that_is_only_a_substring() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    run.remember_agent_turn("成员甲::shared-route", "成员甲", "assistant", "model", "交接");
    let history = run.agent_context_for_request("成员甲::shared-route", "新的交接内容", None);
    assert!(history.contains("交接"));
}
#[test]
fn rejected_plan_json_is_removed_before_the_next_correction_context() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    let key = Run::context_key(run.spec.member(run.spec.main).unwrap());
    let invalid = r#"{"tasks":[{"title":"未闭合"}"#;
    run.remember_agent_turn(&key, "主控", "assistant", "planner", invalid);
    assert!(run.forget_agent_turn(&key, "assistant", invalid));
    let history = run.agent_context_for_request(&key, "请修订 JSON", None);
    assert!(history.is_empty(), "宿主拒绝的规划 JSON 不应进入自动修订上下文");
}
#[test]
fn different_model_handoff_keeps_recipient_history_only_when_not_repeated() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    run.remember_agent_turn("Sol::sol", "Sol", "assistant", "sol-model", "Sol 的完整交接");
    run.remember_agent_turn("Astra::astra", "Astra", "assistant", "astra-model", "Astra 的独立历史");
    let handoff = "上游 Sol 全文开始\nSol 的完整交接\n上游 Sol 全文结束";
    let history = run.agent_context_for_request("Astra::astra", handoff, None);
    assert!(history.contains("Astra 的独立历史"));
    assert!(!history.contains("Sol 的完整交接"));
    let repeated = format!("{handoff}\nAstra 的独立历史");
    assert!(!run
        .agent_context_for_request("Astra::astra", &repeated, None)
        .contains("Astra 的独立历史"));
}
#[test]
fn user_follow_up_is_shared_without_merging_agent_replies() {
    let (_d, s, _w) = setup();
    let run = Run::new(s).unwrap();
    run.remember_agent_turn(
        "DeepSeek::magpie-0",
        "DeepSeek",
        "assistant",
        "deepseek-v4",
        "DeepSeek 的上一条公开答复",
    );
    run.remember_user_turn_for_members("请继续保留上一轮上下文", 42);
    let view = run.snapshot();
    assert_eq!(view.agent_context.len(), 2);
    assert_eq!(
        view.agent_context["DeepSeek::magpie-0"]
            .iter()
            .map(|turn| turn.text.as_str())
            .collect::<Vec<_>>(),
        vec!["DeepSeek 的上一条公开答复", "请继续保留上一轮上下文"]
    );
    assert_eq!(
        view.agent_context["GLM::magpie-1"][0].text,
        "请继续保留上一轮上下文"
    );
}
#[test]
fn conversation_and_agent_context_survive_resume() {
    let (_d, s, _w) = setup();
    let tasks = vec![task(1, 2, &[])];
    let original = Run::restore_plan(s.clone(), tasks.clone()).unwrap();
    let mut previous = original.snapshot();
    previous.conversation.push(ConversationTurn {
        image_ids: Vec::new(),
        run_module: None,
        message_id: String::new(),
        time: 1,
        role: "user".into(),
        text: "继续检查边界条件".into(),
        model: String::new(),
        agent: "用户".into(),
    });
    previous.agent_context.insert(
        "主控::lead".into(),
        vec![ConversationTurn {
            image_ids: Vec::new(),
            run_module: None,
            message_id: String::new(),
            time: 2,
            role: "assistant".into(),
            text: "公开建议".into(),
            model: "模型 A".into(),
            agent: "主控".into(),
        }],
    );
    drop(original);
    let resumed = Run::resume(s, tasks, previous).unwrap();
    let view = resumed.snapshot();
    assert_eq!(view.conversation.len(), 1);
    assert_eq!(view.conversation[0].text, "继续检查边界条件");
    assert_eq!(view.agent_context["主控::lead"][0].text, "公开建议");
}
#[test]
fn scope_block_reports_only_a_safe_location_and_can_be_retried() {
    let (d, _s, mut w) = setup();
    let path = d.path().join("config.yaml");
    let mut t = task(1, 1, &[]);
    t.reads = vec!["a.txt".into(), "config.yaml".into()];
    for (content, label) in [
        (
            "env: sample\r\n  api_key:\t'DUMMY_VALUE_FOR_TESTS'\r\n",
            "api_key",
        ),
        ("env: sample\n-----BEGIN PRIVATE KEY-----\n", "私钥"),
        ("env: sample\nbinary\0test", "空字节"),
        (
            "env: sample\ntoken: short, token: DUMMY_VALUE_FOR_TESTS",
            "token",
        ),
    ] {
        fs::write(&path, content).unwrap();
        w.index = workspace::scan(&w.root, &[]).unwrap();
        let err = w.freeze(std::slice::from_ref(&t)).unwrap_err();
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["blockedFile"], "config.yaml");
        assert_eq!(json["line"], 2);
        assert!(json["reason"].as_str().unwrap().contains(label));
        assert_eq!(json.as_object().unwrap().len(), 3);
        assert!(!json.to_string().contains("DUMMY_VALUE"));
        assert!(w.base.is_empty());
        assert_eq!(fs::read_to_string(&path).unwrap(), content);
    }
    fs::write(&path, b"env: sample\na: 1\n\xff").unwrap();
    let err = w.freeze(&[task(1, 1, &["config.yaml"])]).unwrap_err();
    let json = serde_json::to_value(&err).unwrap();
    assert_eq!(json["line"], 3);
    assert!(json["reason"].as_str().unwrap().contains("UTF-8"));
    assert!(w.base.is_empty());
    fs::write(&path, "env: sample\napi_key: ${API_KEY}\n").unwrap();
    w.freeze(&[t]).unwrap();
    assert_eq!(w.base.len(), 2);
    let generic = serde_json::to_value(ActionError::from("目录已变化")).unwrap();
    assert_eq!(generic, "目录已变化");
}
#[test]
fn normalized_paths_and_closed_modules() {
    let (_d, mut s, w) = setup();
    for path in [
        "../x",
        "a/../../oops",
        "c:\\code",
        ".git/config",
        "API.env",
        "d/x:ads",
        "logs/./test",
        "a//b",
        "src/COM1.rs",
        "NUL",
        "con .rs",
        "secret.pem",
        "a/b ",
        "dir~1/test",
        "~/a",
        "\\\\x\\y",
        "sub/credentials.json",
        ".env.production",
        "node_modules/net.js",
        "aux.",
    ] {
        assert!(workspace::relative(path).is_err(), "accepted {path}")
    }
    s.rules = vec![
        Rule {
            path: "src".into(),
            access: Access::Read,
        },
        Rule {
            path: "src/generated".into(),
            access: Access::Full,
        },
    ];
    for path in ["SRC/a.ts", "src\\generated/x.ts"] {
        assert!(plan::validate(&s, &w, &mut [task(1, 1, &[path])]).is_err())
    }
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["src-other/a.ts"])]).is_ok());
    s.members[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["src-other/x"])]).is_err());
    s.members[0].access = Access::Full;
    s.stages[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["a.txt"])]).is_err());
}
#[test]
fn locks_exclude_nested_projects_not_siblings() {
    let (d, s, _) = setup();
    let inner = d.path().join("nested");
    fs::create_dir(&inner).unwrap();
    let first = Run::new(s.clone()).unwrap();
    assert!(Run::new(s).is_err());
    assert!(Run::new(spec(&inner)).is_err());
    let another = tempfile::tempdir().unwrap();
    let _other = Run::new(spec(another.path())).unwrap();
    first.finish("cancelled", "已取消");
    assert!(Run::new(spec(&inner)).is_ok());
}
#[test]
fn scopes_and_state_do_not_trust_model_claims() {
    let (d, mut s, mut w) = setup();
    fs::write(d.path().join(".env"), "private").unwrap();
    fs::create_dir(d.path().join("internal")).unwrap();
    fs::write(d.path().join("internal/settings.json"), "{}").unwrap();
    s.rules = vec![Rule {
        path: "internal".into(),
        access: Access::Deny,
    }];
    let idx = workspace::scan(&w.root, &s.rules).unwrap();
    assert_eq!(idx.files.len(), 1);
    for mut tasks in [
        vec![task(1, 3, &[])],
        vec![task(2, 1, &[])],
        vec![task(1, 1, &["internal/a"])],
        vec![task(1, 1, &["src", "src/x"])],
        vec![task(1, 1, &["a.txt", "A.TXT"])],
    ] {
        assert!(plan::validate(&s, &w, &mut tasks).is_err())
    }
    let mut t = task(1, 1, &["a.txt"]);
    t.after.push(1);
    assert!(plan::validate(&s, &w, &mut [t.clone()]).is_err());
    t.after.clear();
    w.freeze(&[t.clone()]).unwrap();
    assert!(w.stage(&s, &t, vec![art("other", "x")]).is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","files":[{"path":"no","content":"oops"}]}"#
    )
    .is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","read":{"path":"other","offset":0}}"#
    )
    .is_err());
    assert!(worker::decode(&s, &t, &w, r#"{"summary":"ok","shell":"not accepted"}"#).is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","edits":[{"path":"a.txt","find":"a","replace":"oops"}]}"#
    )
    .is_err());
    let reply =
        r#"{"summary":"done","edits":[{"path":"a.txt","find":"alpha","replace":"updated"}]}"#;
    let worker::Outcome::Done(result) = worker::decode(&s, &t, &w, reply).unwrap() else {
        panic!()
    };
    w.stage(&s, &t, result.artifacts).unwrap();
    assert_eq!(w.text("a.txt"), Some("updated\r\nbeta\r\n"));
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    s.permission = Access::Read;
    assert!(w.apply(&s, &[t]).is_err());
}
#[test]
fn locks_and_dag_for_shared_files_and_accounts() {
    let (_d, s, w) = setup();
    let mut tasks = vec![task(1, 1, &["lib/T.ts"]), task(1, 2, &["LIB/t.ts"])];
    plan::validate(&s, &w, &mut tasks).unwrap();
    assert_eq!(tasks[1].after, [1]);
    assert_eq!(tasks[1].writes[0], "lib/T.ts");
    let mut a = s.members[0].route.clone();
    let mut b = s.members[1].route.clone();
    for r in [&mut a, &mut b] {
        r.model = r.model.replace("workbuddy/", "unit-test-lock/")
    }
    let lease = limits::job(&a, 2, "tmp", &tasks[0]).unwrap();
    let other = task(1, 2, &["independent.txt"]);
    assert!(limits::job(&b, 2, "tmp", &tasks[1]).is_err());
    assert!(limits::job(&b, 1, "tmp", &other).is_err());
    // Same model/account leases may coexist up to the configured cap. The
    // application no longer treats a model name as a single global slot.
    let same_model = limits::job(&a, 2, "tmp", &other).expect("same model can run concurrently");
    drop(same_model);
    assert!(limits::job(&b, 2, "tmp", &other).is_ok());
    drop(lease);
    assert!(limits::job(&b, 1, "tmp", &tasks[1]).is_ok())
}

#[test]
fn stale_input_prevents_all_writes_and_abandon_is_clean() {
    let (d, s, mut w) = setup();
    let mut t = task(1, 1, &["src/b.txt"]);
    t.reads = vec!["a.txt".into()];
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("src/b.txt", "file")]).unwrap();
    fs::write(d.path().join("a.txt"), "edited outside").unwrap();
    assert!(w.apply(&s, &[t]).is_err());
    assert!(!d.path().join("src/b.txt").exists());
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "edited outside"
    );
}
#[test]
fn overlay_then_explicit_apply() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["a.txt", "book/one.md"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(
        &s,
        &t,
        vec![art("a.txt", "next"), art("book/one.md", "chapter")],
    )
    .unwrap();
    assert_eq!(w.list().len(), 2);
    assert_eq!(w.diff("a.txt").unwrap().before, "alpha\r\nbeta\r\n");
    assert!(!d.path().join("book").exists());
    w.apply(&s, &[t.clone()]).unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("book/one.md")).unwrap(),
        "chapter"
    );
    assert!(w.apply(&s, &[t]).is_err())
}
#[test]
fn diff_uses_the_frozen_source_for_long_lines_and_long_paths() {
    let d = tempfile::tempdir().unwrap();
    let path = format!("nested/{}/source-file.txt", "long-directory-name-".repeat(6));
    let full_path = d.path().join(&path);
    fs::create_dir_all(full_path.parent().unwrap()).unwrap();
    let before = format!("{}\n原始文件尾\n", "旧内容".repeat(2400));
    fs::write(&full_path, &before).unwrap();
    let mut s = spec(d.path());
    s.stages.truncate(1);
    let root = workspace::root(&s.root).unwrap();
    let index = workspace::scan(&root, &[]).unwrap();
    let mut w = Workspace::new(root, index);
    let t = task(1, 1, &[&path]);
    w.freeze(&[t.clone()]).unwrap();
    let after = format!("{}\n修改后尾\n", "新内容".repeat(2400));
    w.stage(&s, &t, vec![art(&path, &after)]).unwrap();
    let diff = w.diff(&path).unwrap();
    assert_eq!(diff.path, path);
    assert_eq!(diff.before, before);
    assert_eq!(diff.after, after);
    assert!(!diff.binary);
}

#[test]
fn diff_keeps_each_candidate_separate_and_labels_new_files_without_disk_fallback() {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("existing.txt"), "before\n").unwrap();
    let mut s = spec(d.path());
    s.stages.truncate(1);
    let root = workspace::root(&s.root).unwrap();
    let index = workspace::scan(&root, &[]).unwrap();
    let mut w = Workspace::new(root, index);
    let t = task(1, 1, &["existing.txt", "created.txt"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(
        &s,
        &t,
        vec![art("existing.txt", "after\n"), art("created.txt", "new\n")],
    )
    .unwrap();

    let existing = w.diff("existing.txt").unwrap();
    assert_eq!(existing.nature, "modify");
    assert_eq!(existing.before, "before\n");
    assert_eq!(existing.after, "after\n");
    let created = w.diff("created.txt").unwrap();
    assert_eq!(created.nature, "add");
    assert!(created.before.is_empty());
    assert_eq!(created.after, "new\n");

    let listed = w.list();
    assert_eq!(listed.len(), 2);
    assert!(listed.iter().any(|item| item.path == "existing.txt" && item.nature == "modify"));
    assert!(listed.iter().any(|item| item.path == "created.txt" && item.nature == "add"));
    assert!(!d.path().join("created.txt").exists(), "candidate must remain in the overlay until approval");
}

#[test]
fn successful_finish_keeps_exact_overlay_diff_after_releasing_directory_lock() {
    let (dir, spec, _) = setup();
    let run = Run::new(spec.clone()).unwrap();
    let task = task(1, 1, &["a.txt"]);
    {
        let mut work = run.work.lock().unwrap();
        work.freeze(&[task.clone()]).unwrap();
        work.stage(&spec, &task, vec![art("a.txt", "approved\n候选尾\n")]).unwrap();
    }

    run.finish("done", "已验收");

    // The source may be edited after acceptance. The diff must still come
    // from the frozen baseline and candidate overlay kept by this run.
    fs::write(dir.path().join("a.txt"), "外部后续修改\n").unwrap();
    let diff = run.work.lock().unwrap().diff("a.txt").unwrap();
    assert_eq!(diff.before, "alpha\r\nbeta\r\n");
    assert_eq!(diff.after, "approved\n候选尾\n");
    assert_eq!(diff.nature, "modify");
    assert!(run.locks.lock().unwrap().is_empty());

    // Releasing the lock must allow a new run, while the old run remains the
    // only source of this historical diff.
    let fresh = Run::new(spec).expect("completed run must release its directory lock");
    fresh.finish("cancelled", "测试结束");
}

#[test]
fn failed_finish_discards_overlay_and_never_reconstructs_from_current_disk() {
    let (dir, spec, _) = setup();
    let run = Run::new(spec.clone()).unwrap();
    let task = task(1, 1, &["a.txt"]);
    {
        let mut work = run.work.lock().unwrap();
        work.freeze(&[task.clone()]).unwrap();
        work.stage(&spec, &task, vec![art("a.txt", "candidate")]).unwrap();
    }
    run.finish("failed", "未通过验收");
    fs::write(dir.path().join("a.txt"), "磁盘当前内容").unwrap();
    let error = run.work.lock().unwrap().diff("a.txt").unwrap_err();
    assert!(error.contains("没有可用的前后快照") || error.contains("不在该轮"));
}

#[tokio::test]
async fn diff_without_a_live_snapshot_is_explicitly_unavailable() {
    let error = match flow_diff("missing-run-for-diff".into(), "a.txt".into()).await {
        Ok(_) => panic!("missing run must not fabricate a diff"),
        Err(error) => error,
    };
    assert!(error.contains("执行已离线") || error.contains("快照") || error.contains("不可用"));
}
#[tokio::test]
async fn completed_run_diff_uses_retained_snapshot_after_disk_changes() {
    let (_dir, spec, _work) = setup();
    let run = Run::new(spec).unwrap();
    let mut t = task(1, 1, &["a.txt"]);
    t.reads = vec!["a.txt".into()];
    {
        let mut work = run.work.lock().unwrap();
        work.freeze(&[t.clone()]).unwrap();
        work.stage(&run.spec, &t, vec![art("a.txt", "候选内容\n")]).unwrap();
    }
    let view = register(&run).unwrap();
    run.finish("done", "已验收并写入项目目录");
    fs::write(run.work.lock().unwrap().root.join("a.txt"), "外部后续修改\n").unwrap();
    let diff = flow_diff(view.id.clone(), "a.txt".into()).await.unwrap();
    assert_eq!(diff.before, "alpha\r\nbeta\r\n");
    assert_eq!(diff.after, "候选内容\n");
    assert_eq!(diff.nature, "modify");
    RUNS.lock().unwrap().remove(&view.id);
}
#[test]
fn preview_write_is_visible_and_rolls_back_before_acceptance() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["a.txt"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("a.txt", "preview")]).unwrap();
    w.preview_apply(&s, &[t.clone()]).unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "preview"
    );
    assert!(w.preview_backup.contains_key("a.txt"));
    w.rollback_preview().unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    assert!(w.preview_backup.is_empty());
}
#[test]
fn preview_write_then_accept_keeps_candidate() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["a.txt"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("a.txt", "accepted")]).unwrap();
    w.preview_apply(&s, &[t.clone()]).unwrap();
    w.apply(&s, &[t]).unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "accepted"
    );
}
#[test]
fn blocks_links_and_key_material() {
    let (d, _, w) = setup();
    let dest = tempfile::tempdir().unwrap();
    let junction = d.path().join("overlap");
    #[cfg(windows)]
    junction::create(dest.path(), &junction).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(dest.path(), &junction).unwrap();
    assert!(workspace::check_path(&w.root, "overlap/secret.txt").is_err());
    assert!(workspace::root(&junction.to_string_lossy()).is_err());
    fs::hard_link(d.path().join("a.txt"), d.path().join("alias.txt")).unwrap();
    assert!(workspace::original(&w.root, "alias.txt").is_err());
    assert!(workspace::sensitive(&format!(
        "api_key = '{}'",
        "a".repeat(18)
    )));
    assert!(!workspace::redact(&format!("api_key = '{}'", "a".repeat(18)), 120).contains("aaaa"));
}
#[test]
fn editable_slide_package_with_safe_text() {
    let pages = (0..4)
        .map(|n| slides::Slide {
            title: format!("第 {n} 页"),
            points: vec!["A & B <分享>".into()],
        })
        .collect::<Vec<_>>();
    assert!(slides::render(&pages[..1]).is_err());
    let (bytes, preview) = slides::render(&pages).unwrap();
    assert!(preview.contains("第 4 页"));
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut body = String::new();
    std::io::Read::read_to_string(
        &mut zip.by_name("ppt/slides/slide1.xml").unwrap(),
        &mut body,
    )
    .unwrap();
    assert!(body.contains("A &amp; B &lt;分享&gt;"));
}
#[test]
fn test_copy_executes_candidate_code_not_original() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["sum.test.mjs"]);
    w.freeze(&[t.clone()]).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    for (expected, expr) in [(true, "1+1"), (false, "1+2")] {
        w.stage(&s,&t,vec![art("sum.test.mjs",&format!("import test from 'node:test';import assert from 'node:assert/strict';test('math',()=>assert.equal({expr},2))"))]).unwrap();
        let m = checks::material(&s, &w, &stop).unwrap();
        let res = checks::run("node", 1, 1, m, stop.clone());
        assert_eq!(res.ok, expected, "{}", res.text);
        assert!(!d.path().join("sum.test.mjs").exists());
    }
}

// This opt-in test sends only generated arithmetic examples through the explicitly
// selected WorkBuddy routes. It never sends the repository or uses its test scripts.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "uses two local Magpie models and quota"]
async fn magpie_live_project() {
    let d = tempfile::tempdir().unwrap();
    fs::write(
        d.path().join("north.md"),
        "北区的固定分数为 17。文件 north.txt 里只放这个阿拉伯数字。",
    )
    .unwrap();
    fs::write(
        d.path().join("south.md"),
        "南区的固定分数为 25。文件 south.txt 里只放这个阿拉伯数字。",
    )
    .unwrap();
    fs::write(d.path().join("scores.test.mjs"),"import {readFileSync} from 'node:fs';import test from 'node:test';import assert from 'node:assert/strict';test('total',()=>assert.equal(Number(readFileSync('north.txt','utf8'))+Number(readFileSync('south.txt','utf8')),42));").unwrap();
    let mut cfg = spec(d.path());
    cfg.goal="第一阶段将两个互相独立的抄录任务并行分给不同模型。只读 north.md 按说明生成 north.txt，只读 south.md 按说明生成 south.txt。两份内容之间没有依赖，不修改原文或测试。第二阶段用已有 scores.test.mjs 核对分数和为 42，其后审查并汇总。".into();
    let run = Run::new(cfg).unwrap();
    dispatch::generate(run.clone(), Default::default()).await.unwrap();
    let view = run.snapshot();
    for c in &view.cells {
        println!(
            "stage={} model={} {:?} reads={:?} writes={:?} after={:?}",
            c.task.stage, c.task.model, c.task.title, c.task.reads, c.task.writes, c.task.after
        )
    }
    let first = view
        .cells
        .iter()
        .filter(|c| c.task.stage == 1)
        .collect::<Vec<_>>();
    assert_eq!(first.len(), 2);
    assert_ne!(first[0].task.model, first[1].task.model);
    assert!(view
        .cells
        .iter()
        .flat_map(|c| c.task.writes.iter())
        .all(|p| matches!(p.as_str(), "north.txt" | "south.txt")));
    run.decide(None).unwrap();
    let r = run.clone();
    let handle = tokio::spawn(async move { dispatch::execute(r).await });
    let mut trace = String::new();
    while !handle.is_finished() {
        let snap = run.snapshot();
        let current = format!(
            "{} {} #{} calls={} peak={}",
            snap.status, snap.message, snap.stage, snap.calls, snap.peak
        );
        if trace != current {
            println!("{current}");
            trace = current;
        }
        if snap.status == "testApproval" {
            assert!(!d.path().join("north.txt").exists() && !d.path().join("south.txt").exists());
            let mut v = run.view.lock().unwrap();
            v.set(
                "working",
                "已核对仅写入两个文本文件，允许执行固定本地算术测试",
            );
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    let result = handle.await.unwrap();
    let v = run.snapshot();
    for e in &v.events {
        println!("{} {}", e.time, e.text);
    }
    for t in &v.tests {
        println!("test: {} {}", t.ok, t.text);
    }
    result.unwrap();
    assert_eq!(v.status, "preview");
    assert_eq!(v.peak, 2);
    assert!(v.tests.last().unwrap().ok);
    assert!(v.cells[0].started < v.cells[1].ended && v.cells[1].started < v.cells[0].ended);
    run.commit().unwrap();
    for (name, expected) in [("north.txt", "17"), ("south.txt", "25")] {
        assert_eq!(
            fs::read_to_string(d.path().join(name)).unwrap().trim(),
            expected
        );
    }
    println!(
        "Magpie LIVE passed · {} calls · {} ms",
        v.calls,
        now() - v.started
    );
}

#[test]
fn earlier_readers_cannot_be_overtaken_by_a_waiting_writer() {
    let (_d, s, w) = setup();
    let mut first = task(1, 1, &[]);
    first.reads = vec!["a.txt".into()];
    let mut another = first.clone();
    another.model = 2;
    let mut write = task(1, 1, &["A.txt"]);
    write.reads = vec!["a.txt".into()];
    let mut jobs = vec![first, another, write, task(1, 2, &["a.txt"])];
    for _ in 0..2 {
        plan::validate(&s, &w, &mut jobs).unwrap();
        assert!(jobs[0].after.is_empty() && jobs[1].after.is_empty());
        assert_eq!(jobs[2].after, vec![1, 2]);
        assert_eq!(jobs[3].after, vec![3]);
    }
}

#[test]
fn privacy_and_long_file_diff() {
    let (d, mut s, mut w) = setup();
    s.rules = vec![
        Rule {
            path: "excluded".into(),
            access: Access::Deny,
        },
        Rule {
            path: "excluded/sub".into(),
            access: Access::Read,
        },
    ];
    let text = plan::prompt(&s, &w).text;
    assert!(!text.contains("excluded"));
    assert!(!text.contains("…（已截断）"), "规划输入不得把截断片段当作完整文件清单");
    assert!(!workspace::sensitive(
        "task-description-very-long-example.md"
    ));
    assert!(workspace::sensitive(
        "token: null, token: 'fake_value_to_exercise_redaction'"
    ));
    assert!(workspace::sensitive("sk-a sk-01234567891234567890"));
    let prefix = "一行文字\n".repeat(3600);
    fs::write(d.path().join("a.txt"), format!("{prefix}old_end\n")).unwrap();
    let t = task(1, 1, &["a.txt"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("a.txt", &format!("{prefix}new_end\n"))])
        .unwrap();
    s.stages.push(stage(Kind::Review, "验收"));
    let mut reviewer = task(2, 2, &[]);
    reviewer.reads = vec!["a.txt".into()];
    let mut review = worker::context(&s, &reviewer, &w, &View::default(), "").unwrap();
    review.text.push_str(worker::REVIEW_RESPONSE);
    let full = review.clone().prepare(vec![], true, None).unwrap();
    let request = &full.messages.last().unwrap().content;
    assert!(request.contains(&format!("{prefix}old_end\n")));
    assert!(request.contains(&format!("{prefix}new_end\n")));
    assert!(request.ends_with(worker::REVIEW_RESPONSE));
    // Neither half of the actual diff may be dropped to meet a tiny budget.
    let error = review.prepare(vec![], true, Some(1500)).err().unwrap();
    assert!(error.contains("审查证据") && error.contains("未发送"));
    assert!(worker::decode(
        &s,
        &reviewer,
        &w,
        r#"{"summary":"pass","approved":true,"files":[{"path":"a.txt","content":"overwrite"}]}"#
    )
    .is_err());
}

#[test]
fn upstream_agent_messages_are_complete_and_ordered_or_explicitly_blocked() {
    let (_d, mut s, w) = setup();
    s.stages.push(stage(Kind::Analysis, "复核"));
    let first = task(1, 1, &[]);
    let second = task(2, 2, &[]);
    let mut first_cell = Cell::from(first);
    first_cell.state = "done".into();
    first_cell.output = format!("消息开头\n{}\n消息结尾", "完整内容".repeat(900));
    let mut second_cell = Cell::from(second.clone());
    second_cell.state = "busy".into();
    let view = View { cells: vec![first_cell, second_cell], ..View::default() };
    let context = worker::context(&s, &second, &w, &view, "").unwrap().text;
    assert!(context.contains("消息开头") && context.contains("消息结尾"));
    assert!(!context.contains("已截断"));
    let oversized = View {
        cells: vec![Cell {
            state: "done".into(),
            output: "超长".repeat(10_000),
            ..view.cells[0].clone()
        }, view.cells[1].clone()],
        ..View::default()
    };
    let request = worker::context(&s, &second, &w, &oversized, "").unwrap();
    let full = request.clone().prepare(vec![], false, None).unwrap();
    assert!(full.messages[0].content.contains(&oversized.cells[0].output));
    assert!(crate::workbuddy::check_envelope(&full.messages).is_ok());
    assert!(crate::workbuddy::check(&full.messages).is_err());
    let error = request.prepare(vec![], false, Some(1000)).err().unwrap();
    assert!(error.contains("未发送") && error.contains("Token"));
    let marked = View {
        cells: vec![Cell {
            state: "done".into(),
            output: "旧片段…（已截断）".into(),
            ..view.cells[0].clone()
        }, view.cells[1].clone()],
        ..View::default()
    };
    let error = worker::context(&s, &second, &w, &marked, "").unwrap_err().to_string();
    assert!(error.contains("旧截断") && error.contains("无法核验全文"));
}

#[test]
fn chinese_upstream_handoff_preserves_exact_unicode_text_and_utf8_payload() {
    let (_d, mut s, w) = setup();
    s.stages.push(stage(Kind::Analysis, "复核"));
    let first = task(1, 1, &[]);
    let second = task(2, 2, &[]);
    let body = format!("{}{}{}", "汉字交接资料。".repeat(553), "汉字交接资料", "尾部校验");
    assert_eq!(body.chars().count(), 3881);
    let mut first_cell = Cell::from(first);
    first_cell.state = "done".into();
    first_cell.output = body.clone();
    let view = View { cells: vec![first_cell, Cell::from(second.clone())], ..View::default() };
    let context = worker::context(&s, &second, &w, &view, "").unwrap().text;
    assert!(context.contains(&body[.."汉字交接资料。".len()]));
    assert!(context.contains("尾部校验"));
    assert_eq!(context.matches(&body).count(), 1);
    assert_eq!(body.as_bytes().len(), body.chars().count() * 3);
}

#[test]
fn complete_replies_over_the_guideline_reach_history_and_next_agent_verbatim() {
    let (d, mut s, w) = setup();
    s.stages.push(stage(Kind::Analysis, "核对原文"));
    let t = task(1, 1, &[]);
    assert_eq!(s.members[0].response_limit, DEFAULT_AGENT_RESPONSE_LIMIT);
    for (limit, count) in [(5000, 5000), (5000, 6307), (7777, 7778), (10_000, 10_001),
                           (MAX_AGENT_RESPONSE_LIMIT, 65_537), (5000, 360_000)] {
        s.members[0].response_limit = limit;
        let original = format!("首\n{}\n尾", "界".repeat(count - 4));
        let raw = serde_json::json!({ "summary": original }).to_string();
        let worker::Outcome::Done(product) = worker::decode(&s, &t, &w, &raw).unwrap()
            else { panic!("complete report must be accepted") };
        assert_eq!(product.summary, original);
        let run = Run::new(spec(d.path())).unwrap();
        run.remember_agent_turn("key", "agent", "assistant", "m", &product.summary);
        assert_eq!(run.snapshot().agent_context["key"][0].text, original);
        let view = View { cells: vec![Cell { state:"done".into(), output:product.summary, ..Cell::from(t.clone()) }],
            ..View::default() };
        let next = worker::context(&s, &task(2, 2, &[]), &w, &view, "").unwrap();
        assert!(next.text.contains(&original));
        // A broken frame must still fail even with a long, valid prefix.
        assert!(worker::decode(&s, &t, &w, &raw[..raw.len()-1]).is_err());
    }
}

#[test]
fn agent_request_carries_the_configured_unicode_limit_instruction() {
    let request = super::dispatch::constrained_agent_request("任务正文", 10_000);
    assert!(request.contains("任务正文"));
    assert!(request.contains("建议最多 10000 个 Unicode 字符"));
    assert!(request.contains("必要时可超出建议值"));
    assert!(request.contains("不是 token"));
    assert!(request.contains("不得截断或用摘要冒充全文"));
}

#[test]
fn invalid_agent_response_limit_is_rejected() {
    let (_d, mut s, _w) = setup();
    s.members[0].response_limit = MIN_AGENT_RESPONSE_LIMIT - 1;
    assert!(s.validate().is_err());
    s.members[0].response_limit = MAX_AGENT_RESPONSE_LIMIT + 1;
    assert!(s.validate().is_err());
}

#[test]
fn review_and_test_roles_are_scoped() {
    let (_d, mut s, w) = setup();
    s.stages = vec![stage(Kind::Test, "测试")];
    s.members[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &[])]).is_err());
    assert!(plan::validate(&s, &w, &mut [task(1, 2, &[])]).is_ok());
    s.stages[0].pinned = 1;
    assert!(s.validate().is_err());
    s.test = "static".into();
    assert!(s.validate().is_ok());
    s.stages = vec![stage(Kind::Slides, "导出")];
    s.stages[0].pinned = 1;
    assert!(s.validate().is_err());
    s.stages[0].pinned = 2;
    assert!(s.validate().is_ok());
}

#[test]
fn diagnostic_tests_check_only_explicit_reads_and_cannot_write() {
    let (d, mut s, mut w) = setup();
    let stop = Arc::new(AtomicBool::new(false));
    s.test = "static".into();
    s.report_on_failure = true;
    s.permission = Access::Read;
    s.stages = vec![
        stage(Kind::Analysis, "梳理"),
        stage(Kind::Test, "检查"),
        stage(Kind::Summary, "报告"),
    ];
    s.validate().unwrap();
    let mut tasks = [task(1, 1, &[]), task(2, 2, &[]), task(3, 1, &[])];
    assert!(plan::validate(&s, &w, &mut tasks).is_err());
    tasks[0].reads.push("a.txt".into());
    plan::validate(&s, &w, &mut tasks).unwrap();
    w.freeze(&tasks).unwrap();
    let proof = |w: &Workspace| {
        checks::run(
            &s.test,
            2,
            1,
            checks::material(&s, w, &stop).unwrap(),
            stop.clone(),
        )
    };
    let passed = proof(&w);
    assert!(passed.ok && passed.text.contains("1 份文件"));
    fs::write(d.path().join("a.txt"), "<<<<<<< HEAD\nconflict").unwrap();
    w.freeze(&tasks).unwrap();
    let failed = proof(&w);
    assert!(!failed.ok);
    let view = View {
        tests: vec![Proof { current: true, ..failed }],
        ..View::default()
    };
    let message = worker::context(&s, &tasks[2], &w, &view, "").unwrap().text;
    assert!(
        message.contains("测试报告") && message.contains("未通过") && message.contains("合并冲突")
    );
    assert!(!message.contains("本轮待应用的变更"));
    tasks[0].writes.push("a.txt".into());
    assert!(plan::validate(&s, &w, &mut tasks).is_err());
    s.stages[0].kind = Kind::Build;
    assert!(s.validate().is_err());
    s.stages[0].kind = Kind::Test;
    assert!(s.validate().is_err());
}

#[test]
fn failed_static_and_empty_test_commands_are_not_successes() {
    let (_d, mut s, mut w) = setup();
    let stop = Arc::new(AtomicBool::new(false));
    let t = task(1, 1, &["bad.json"]);
    w.freeze(&[t.clone()]).unwrap();
    for (case, source) in [
        ("static", "{"),
        ("static", "<<<<<<< HEAD\n{}"),
        ("node", "{}"),
    ] {
        s.test = case.into();
        w.stage(&s, &t, vec![art("bad.json", source)]).unwrap();
        let data = checks::material(&s, &w, &stop).unwrap();
        let result = checks::run(&s.test, 1, 1, data, stop.clone());
        assert!(!result.ok, "{case}: {}", result.text);
    }
}

#[test]
#[ignore = "requires Python, npm and a working Rust toolchain on PATH"]
fn local_test_runners() {
    let stop = Arc::new(AtomicBool::new(false));
    for (tool, files) in [
      ("python",vec![("test_calc.py","import unittest\nclass Local(unittest.TestCase):\n    def test_sum(self): self.assertEqual(40+2,42)\n")]),
      ("npm",vec![("package.json",r#"{"name":"sample","scripts":{"pretest":"node invalid.js","test":"node verify.js"}}"#),("verify.js","if (40+2 !== 42) process.exit(1); console.log('smoke ok');")]),
      ("cargo",vec![("Cargo.toml","[package]\nname='test_sample'\nversion='0.1.0'\nedition='2021'\n"),("src/lib.rs","#[test] fn add(){assert_eq!(40+2,42);}")])
    ] {
       let (d,mut s,mut w)=setup();
       s.test=tool.into();
       let t=task(1,1,&files.iter().map(|x|x.0).collect::<Vec<_>>());
       w.freeze(&[t.clone()]).unwrap();
       w.stage(&s,&t,files.iter().map(|(p,body)|art(p,body)).collect()).unwrap();
       let m=checks::material(&s,&w,&stop).unwrap();
       let result=checks::run(tool,1,1,m,stop.clone());
       println!("{} => {}",tool,result.text);
       assert!(result.ok,"{}: {}",tool,result.text);
       assert!(!d.path().join(files[0].0).exists());
    }
}

#[test]
fn dispatch_uses_order_not_task_index_and_groups_only_matching_jobs() {
    let (_dir, mut spec, _) = setup();
    let jobs: Vec<Cell> = vec![
        task(1, 2, &[]).into(),
        task(1, 1, &[]).into(),
        task(2, 1, &[]).into(),
    ];
    let queue = |spec: &Spec| {
        order::queue(spec, &jobs, 1)
            .into_iter()
            .map(|d| (d.index, d.wait))
            .collect::<Vec<_>>()
    };
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[0].skill = "实现、 API 、实现".into();
    spec.members[1].skill = "api,实现".into();
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    spec.members[0].group = "Team A ".into();
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[1].skill = "审稿".into();
    spec.members[1].group = "team a".into();
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    spec.order_mode = OrderMode::Parallel;
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[1].group.clear();
    spec.order_mode = OrderMode::Serial;
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    assert_eq!(jobs[0].task.model, 2);
    assert!(jobs[0].task.after.is_empty());
    assert_eq!(order::queue(&spec, &jobs, 2)[0].wait, None);
}

#[test]
fn ordered_execution_respects_reverse_file_dependencies() {
    let (_dir, mut spec, w) = setup();
    spec.stages.truncate(1);
    spec.order_mode = OrderMode::Serial;
    let mut tasks = vec![
        task(1, 2, &["base.ts"]),
        task(1, 1, &["other.ts"]),
        task(1, 2, &["last.ts"]),
    ];
    tasks[1].reads.push("Base.ts".into());
    plan::validate(&spec, &w, &mut tasks).unwrap();
    assert_eq!(tasks[1].after, [1]);
    let cells = tasks.into_iter().map(Cell::from).collect::<Vec<_>>();
    let sequence = order::queue(&spec, &cells, 1)
        .into_iter()
        .map(|d| (d.index, d.wait))
        .collect::<Vec<_>>();
    assert_eq!(sequence, [(1, Some(0)), (0, None), (2, Some(1))]);
    assert!(cells[2].task.after.is_empty());
}

#[test]
fn order_modes_are_backwards_compatible_and_groups_are_local() {
    let (_dir, mut spec, w) = setup();
    assert_eq!(OrderMode::default(), OrderMode::Parallel);
    for m in &mut spec.members {
        m.group = "PRIVATE-GROUP".to_string();
    }
    let msg = plan::prompt(&spec, &w).text;
    assert!(!msg.contains("PRIVATE-GROUP"));
    assert!(msg.contains("\"orderGroup\":1"));
    assert!(msg.contains("\"orderMode\":\"specialty\""));
    spec.members[0].group = "a".repeat(33);
    assert!(spec.validate().is_err());
}

#[test]
fn resume_rebuilds_writes_review_and_summary_even_with_identical_titles() {
    let (_d, mut s, _) = setup();
    s.stages.extend([stage(Kind::Review, "复核"), stage(Kind::Summary, "汇总")]);
    let tasks = vec![task(1, 1, &["a.txt"]), task(2, 2, &[]), task(3, 1, &[])];
    let run = Run::restore_plan(s.clone(), tasks).unwrap();
    run.decide(None).unwrap();
    let mut a = run.snapshot();
    let tasks: Vec<_> = a.cells.iter().map(|c| c.task.clone()).collect();
    {
        let mut w = run.work.lock().unwrap();
        w.stage(&s, &tasks[0], vec![art("a.txt","AAAA")]).unwrap();
        evidence::refresh(&mut a, &w);
    }
    for c in &mut a.cells { c.state = "done".into(); c.output = "旧版已通过".into(); }
    a.tests.push(Proof { current: true, ok: true, ..Default::default() });
    drop(run);
    let resumed = Run::resume(s.clone(), tasks.clone(), a.clone()).unwrap();
    let mut b = resumed.snapshot();
    let mut w = resumed.work.lock().unwrap();
    w.stage(&s, &tasks[0], vec![art("a.txt","BBBB")]).unwrap();
    evidence::refresh(&mut b, &w);
    assert_ne!(a.snapshot_id,b.snapshot_id);
    assert_eq!(b.source_run_id, a.id);
    assert!(b.cells.iter().all(|c| c.state == "pending" && c.output.is_empty()
        && c.evidence.is_none() && c.responses[0].text == "旧版已通过"));
    assert!(!b.tests[0].current);
    assert!(evidence::confirm(&b,Some(&a.snapshot_id),true).is_err());
    assert!(!evidence::blockers(&s, &b).is_empty());
    assert!(!worker::context(&s, &tasks[1], &w, &b, "").unwrap().text.contains("旧版已通过"));
    drop(w);
    drop(resumed);
    a.preview_written = true;
    assert!(Run::resume(s, tasks, a).is_err());
}

#[test]
fn versions_cover_binary_baseline_criteria_and_only_actual_parallel_inputs() {
    let (_d, s, mut w) = setup();
    let mut tasks = [task(1,1,&["a.txt"]),task(1,2,&["b.txt"])];
    plan::validate(&s,&w,&mut tasks).unwrap();
    w.freeze(&tasks).unwrap();
    let mut v = View { id: "r".into(), cells: tasks.clone().map(Cell::from).into(), ..Default::default() };
    v.cells[0].state = "busy".into();
    evidence::begin(&s,&mut v,&w);
    let missing = v.snapshot_id.clone();
    w.base.insert("b.txt".into(),Some(vec![]));
    assert_ne!(missing,evidence::snapshot(&v,&w));
    w.base.insert("b.txt".into(),None);
    let sent = evidence::ticket(&s,&v,&w,0).unwrap();
    let mut other = art("b.txt","X");
    other.author = 2;
    w.stage(&s,&tasks[1],vec![other]).unwrap();
    evidence::refresh(&mut v,&w);
    assert_ne!(missing,v.snapshot_id);
    assert!(evidence::valid(&s,&v,&w,0,&sent));
    v.set("paused","暂停");
    assert_eq!(v.snapshot_id,evidence::snapshot(&v,&w));
    w.changes.get_mut("b.txt").unwrap().bytes = vec![0xff];
    assert_ne!(v.snapshot_id,evidence::snapshot(&v,&w));
    v.cells[0].attempt += 1;
    assert!(!evidence::valid(&s,&v,&w,0,&sent));
    v.cells[0].attempt -= 1;
    w.stage(&s,&tasks[0],vec![art("a.txt","Y")]).unwrap();
    assert!(!evidence::valid(&s,&v,&w,0,&sent));
    v.cells[0].task.accept.push_str("复验");
    assert_ne!(v.spec_version, evidence::spec_version(&s,&v));
}

#[test]
fn external_copy_manifest_detects_unlisted_dependency_edits_and_additions() {
    let (d,s,mut w) = setup();
    let stop = AtomicBool::new(false);
    w.freeze(&[task(1,1,&["b.txt"])]).unwrap();
    let proof = checks::material(&s,&w,&stop).unwrap().id;
    checks::verify(&s,&w,&stop,&proof).unwrap();
    fs::write(d.path().join("a.txt"),"Alpha\r\nbeta\r\n").unwrap();
    assert!(checks::verify(&s,&w,&stop,&proof).is_err());
    fs::write(d.path().join("a.txt"),"alpha\r\nbeta\r\n").unwrap();
    fs::write(d.path().join("extra.test.mjs"),"1").unwrap();
    assert!(checks::verify(&s,&w,&stop,&proof).is_err());
}

fn preview_fixture(s: Spec, path: &str, candidate: &str) -> Arc<Run> {
    let t = task(1, 1, &[path]);
    let run = Run::restore_plan(s,vec![t.clone()]).unwrap();
    run.decide(None).unwrap();
    {
        let mut v = run.view.lock().unwrap();
        let mut w = run.work.lock().unwrap();
        v.cells[0].state = "busy".into();
        let mut proof = evidence::ticket(&run.spec,&v,&w,0).unwrap();
        w.stage(&run.spec, &t, vec![art(path, candidate)]).unwrap();
        evidence::refresh(&mut v,&w);
        proof.accepted = true;
        proof.snapshot_id = v.snapshot_id.clone();
        v.cells[0].evidence = Some(proof);
        v.cells[0].state = "done".into();
        v.set("preview","确认");
    }
    run
}

#[tokio::test]
async fn apply_rejects_same_paragraph_conflict_and_retains_candidate_diff() {
    let dir = tempfile::tempdir().unwrap();
    let path = "index.html";
    let file = dir.path().join(path);
    let original = "<p>原始文字</p>\n";
    let candidate = "<p>候选文字</p>\n";
    let external = "<p>外部修改保留</p>\n";
    fs::write(&file, original).unwrap();
    let mut s = spec(dir.path());
    s.stages.truncate(1);
    let run = preview_fixture(s, path, candidate);
    let v = register(&run).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), original);
    fs::write(&file, external).unwrap();

    let result = flow_action(v.id.clone(), v.version, "apply".into(), None, Some(v.snapshot_id), None).await;
    let diff = flow_diff(v.id.clone(), path.into()).await;
    RUNS.lock().unwrap().remove(&v.id);
    let error = result.err().expect("must reject the changed file").into_message();
    assert!(error.contains("前置检查未通过，未写入文件"), "{error}");
    let blocked = run.snapshot();
    assert_eq!(blocked.status, "preview");
    assert!(!blocked.files_applied && !blocked.preview_written && blocked.accepted_snapshot.is_empty());
    assert!(blocked.preconditions.iter().any(|item| {
        item.path == path && item.operation == "写入" && item.status == "failed"
    }));
    assert_eq!(fs::read_to_string(&file).unwrap(), external);
    let diff = diff.unwrap();
    assert_eq!(diff.before, original);
    assert_eq!(diff.after, candidate);
}

#[tokio::test]
async fn confirmations_are_bound_to_the_run_snapshot_and_preview_is_not_acceptance() {
    let (d,s,_) = setup();
    let run = preview_fixture(s, "a.txt", "candidate");
    let v = register(&run).unwrap();
    for id in [None, Some("expired".into())] {
        assert!(flow_action(v.id.clone(),v.version,"apply".into(),None,id, None).await.is_err());
        assert_eq!(run.snapshot().status,"preview");
    }
    let p = flow_action(v.id.clone(),v.version,"preview_write".into(),None,Some(v.snapshot_id.clone()), None).await.unwrap();
    assert!(p.preview_written && !p.files_applied && p.accepted_snapshot.is_empty());
    assert!(flow_action(v.id.clone(),v.version,"apply".into(),None,Some(v.snapshot_id.clone()), None).await.is_err());
    fs::write(d.path().join("a.txt"),"external").unwrap();
    assert!(flow_action(v.id.clone(),p.version,"apply".into(),None,Some(v.snapshot_id.clone()), None).await.is_err());
    let cancelled = flow_action(v.id,0,"cancel".into(),None,None, None).await.unwrap();
    assert!(cancelled.message.contains("人工核对") && cancelled.preview_written);
    assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(),"external");
}

#[test]
fn required_receipt_is_checked_at_commit_even_without_ui_and_no_test_is_optional() {
    let (d,s,_) = setup();
    let run = preview_fixture(s, "a.txt", "candidate");
    run.view.lock().unwrap().cells[0].evidence.as_mut().unwrap().accepted = false;
    assert!(run.commit().is_err());
    run.view.lock().unwrap().cells[0].evidence.as_mut().unwrap().accepted = true;
    run.commit().unwrap();
    let view = run.snapshot();
    assert!(view.files_applied && !view.preview_written);
    assert_eq!(view.accepted_snapshot,view.snapshot_id);
    assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(),"candidate");
}

#[test]
fn explicit_takeover_never_grants_write_access_or_breaks_a_pin() {
    for pinned in [true,false] {
        let (_d,mut s,_) = setup();
        s.stages.push(stage(Kind::Review,"核对"));
        s.repair = false;
        if pinned { s.stages[0].pinned=2; } else { s.members[0].access=Access::Read; }
        let tasks = vec![task(1,2,&["a.txt"]),task(2,2,&[])];
        let run = Run::restore_plan(s,tasks).unwrap();
        run.decide(None).unwrap();
        let mut v = run.view.lock().unwrap();
        v.cells[0].attempt=1;
        v.stage=2;
        let issue = Failure::worker(&v,0,FailureKind::Defect,"确需修复");
        repair::hold(&run.spec,&mut v,vec![issue]);
        assert!(repair::prepare(&run,&mut v,"takeover",&[]).is_err());
        assert_eq!(v.cells[0].task.model,2);
        assert_eq!(v.status,"needsAction");
        assert_eq!(v.rollback_count,0);
    }
}

#[test]
fn missing_legacy_fields_are_different_from_a_renumbered_modern_sample() {
    let legacy:View=serde_json::from_str(include_str!("../../../tests/fixtures/project-history-legacy.json")).unwrap();
    let renumbered:View=serde_json::from_str(include_str!("../../../tests/fixtures/project-history-renumbered.json")).unwrap();
    assert_eq!(legacy.version,renumbered.version);
    assert!(legacy.cells[0].task.task_id.is_empty() && legacy.snapshot_id.is_empty());
    assert!(!renumbered.cells[0].task.task_id.is_empty() && !renumbered.snapshot_id.is_empty());
    assert!(!legacy.tests[0].current);
    assert!(legacy.cells[0].evidence.is_none() && legacy.cells[0].review.is_none());
    assert_eq!(legacy.cells[0].output,"历史答复");
}

#[test]
fn reviewer_identity_covers_all_actual_contributors_aliases_and_takeover() {
    let (_d,mut s,mut w)=setup();
    s.stages.push(stage(Kind::Review,"复核"));
    let write=task(1,1,&["a.txt"]);
    let mut audit=task(2,2,&[]);
    w.freeze(&[write.clone()]).unwrap();
    w.stage(&s,&write,vec![art("a.txt","change")]).unwrap();
    let mut v=View {changes:w.list(),..Default::default()};
    let mut stamp=Stamp { actor:evidence::actor(&s.members[0]),..Default::default() };
    review::contributed(&mut v,&write,&stamp,&write.writes);
    assert!(review::identity(&s,&v,&audit).unwrap().0);
    s.members[0].label="现在叫其他名字".into();
    audit.model=1;
    assert!(!review::identity(&s,&v,&audit).unwrap().0);
    let mut next=write.clone();
    next.model=2;
    stamp.actor=evidence::actor(&s.members[1]);
    review::contributed(&mut v,&next,&stamp,&next.writes);
    for m in [1,2] {
        audit.model=m;
        assert!(!review::identity(&s,&v,&audit).unwrap().0);
    }
    v.contributions.clear();
    v.main_takeover=true;
    audit.model=s.main;
    assert!(!review::identity(&s,&v,&audit).unwrap().0);
    s.members.swap(0,1);
    v.main_takeover=false;
    stamp.actor=evidence::actor(&s.members[1]);
    review::contributed(&mut v,&next,&stamp,&next.writes);
    audit.model=2;
    assert!(!review::identity(&s,&v,&audit).unwrap().0);
}

#[test]
fn review_protocol_refuses_mixed_decisions_stale_refs_and_unsourced_commands() {
    let (_d,mut s,w)=setup();
    s.stages.push(stage(Kind::Review,"复核"));
    let mut t=task(2,2,&[]);
    let decode=|raw| match worker::decode(&s,&t,&w,raw) {
        Ok(worker::Outcome::Done(p))=>p.review,
        _=>None,
    };
    assert!(decode(r#"{"summary":"x","decision":"pass","approved":true}"#).is_none());
    assert!(decode(r#"{"summary":"x","decision":"rework","paths":["a.txt"]}"#).is_none());
    assert!(decode(r#"{"summary":"x","decision":"pass","command":"anything"}"#).is_none());
    let stale=decode(r#"{"summary":"x","decision":"pass","evidenceRefs":["old"]}"#).unwrap();
    let legacy=decode(r#"{"summary":"x","approved":true}"#).unwrap();
    let escalating=decode(r#"{"summary":"x","decision":"escalate","unverified":["缺少输入"]}"#).unwrap();
    let v=View::default();
    for report in [stale,escalating] {
        assert_eq!(review::assess(&s,&v,&t,report).unwrap().blocker,Some(FailureKind::Clarify));
    }
    assert!(review::assess(&s,&v,&t,legacy.clone()).unwrap().blocker.is_none());
    t.independent_required=true;
    assert!(review::assess(&s,&v,&t,legacy).unwrap().blocker.is_some());
}

#[test]
fn counterexample_must_exist_in_frozen_source_and_named_runner_success() {
    let d=tempfile::tempdir().unwrap();
    let s=spec(d.path());
    let path="compat.test.mjs";
    fs::write(d.path().join(path),"import test from 'node:test'; import assert from 'node:assert/strict';test('legacy-zero',()=>assert.equal(Number('000'),0));").unwrap();
    let root=workspace::root(&s.root).unwrap();
    let mut w=Workspace::new(root.clone(),workspace::scan(&root,&[]).unwrap());
    let mut tasks=vec![task(1,1,&["schema.ts"]),task(2,2,&[]),task(3,2,&[]),task(4,1,&[])];
    tasks[0].reads.push(path.into());
    plan::validate(&s,&w,&mut tasks).unwrap();
    tasks[0].high_risk=false;
    assert!(review::validate(&s,&mut tasks).is_err());
    tasks[0].criteria.push(Counterexample { case_name:"legacy-zero".into(),input:"000".into(),
        expected:",0".into(),source:path.into(),required:false });
    review::validate(&s,&mut tasks).unwrap();
    assert!(tasks[0].criteria[0].required);
    w.freeze(&tasks).unwrap();
    let mut v=View { cells:tasks.into_iter().map(Cell::from).collect(), ..Default::default() };
    let stop=Arc::new(AtomicBool::new(false));
    let mut material=checks::material(&s,&w,&stop).unwrap();
    material.requested=review::requested_cases(&v,&w,2);
    assert_eq!(material.requested.len(),1);
    let mut proof=checks::run("node",2,1,material,stop);
    assert!(proof.ok,"{}",proof.text);
    assert_eq!(proof.verified_cases,vec!["legacy-zero"],"{}",proof.text);
    proof.current=true;
    v.tests.push(proof);
    assert!(review::missing(&v).is_empty());
    v.cells[0].task.criteria[0].input="not-in-file".into();
    assert!(review::requested_cases(&v,&w,2).is_empty());
    assert_eq!(review::missing(&v),vec!["legacy-zero"]);
    let c=&v.cells[0].task.criteria[0];
    for row in ["legacy-zero","not ok 1 - legacy-zero","ok 1 - legacy-zero-fake","ok 1 - legacy-zero # SKIP"] {
        assert!(!review::passed("node",row,c));
    }
}

#[test]
fn an_evicted_active_receipt_is_finalized_through_its_original_identity() {
    let (_dir, spec, _) = setup();
    let run = Run::new(spec).unwrap();
    let v = run.snapshot();
    ledger::register(&v, &run.spec.root).unwrap();
    let original = ledger::Origin {
        image_ids: Vec::new(),
        run_id: v.id.clone(), message_id: uuid::Uuid::new_v4().to_string(), sent_at: 77,
        message: "原始请求".into(), retry_of: None,
    };
    let (record, first) = ledger::claim(&original, &v.project_id, &v.room_id, 1).unwrap();
    assert!(first);
    {
        let mut view = run.view.lock().unwrap();
        Run::publish(&mut view,record);
        for n in 0..50 {
            Run::publish(&mut view,AppendMessage {id: n.to_string(),status:"failed".into(),..Default::default()});
        }
        assert!(!view.append_messages.iter().any(|item|item.id == original.message_id));
    }
    run.append_status(&original.message_id,"applied",2,"");
    let (record, again) = ledger::claim(&original, &v.project_id, &v.room_id, 2).unwrap();
    assert!(!again);
    assert_eq!(record.status,"applied");
    assert_eq!(record.sent_at,77);
}
