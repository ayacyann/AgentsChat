//! Synthetic project and loopback lead. Exercise planning, version checks,
//! test authorization, the real Node runner and the independent review path.
use super::*;

fn jobs() -> Vec<Task> {
    let mut t = task(1, 2, &["record.mjs"]);
    t.accept = "旧记录缺少字段时显示空态".into();
    t.goal = "在严格保持 schema.ts 旧数据兼容的前提下增强显示和恢复入口".into();
    vec![t, task(2, 1, &[]), task(3, 1, &[]), task(4, 1, &[])]
}

fn reply(file: &str) -> Value {
    json!({"cases":[{"task":1,"criteria":[{
        "source":file,"caseName":"missing-field","input":"{}","expected":"empty","required":false
    }]}]})
}

fn checklist(v: &View) -> Vec<Task> {
    v.cells.iter().map(|c| c.task.clone()).collect()
}

#[tokio::test]
async fn planner_and_revision_own_cases_without_granting_execution_or_replacing_the_plan() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    let log = endpoint(&mut s, |calls| {
        Some(if calls.len() % 2 == 1 {
            json!({"tasks":jobs()})
        } else {
            reply("tests/acceptance-1.test.mjs")
        })
    })
    .await;
    let run = Run::new(s).unwrap();
    dispatch::generate(run.clone(), Default::default())
        .await
        .unwrap();
    let v = run.snapshot();
    assert_eq!(v.status, "plan");
    assert!(v.case_test.is_none());
    assert!(v.cells[0].task.high_risk && v.cells[0].task.criteria[0].required);
    assert_eq!(
        v.cells[0].task.writes,
        ["record.mjs", "tests/acceptance-1.test.mjs"]
    );
    assert_eq!(v.cells[0].task.model, 2);
    assert!(
        run.decide(None).is_err(),
        "static must never serve as proof"
    );
    assert!(v.tests.is_empty() && v.changes.is_empty() && !v.files_applied);
    assert!(!dir.path().join("tests").exists());
    dispatch::revise_plan(run.clone(), "保留旧数据兼容", v.version, Default::default())
        .await
        .unwrap();
    let next = run.snapshot();
    assert_eq!(next.cells[0].task.criteria.len(), 1);
    assert_eq!(next.status, "plan");
    assert!(next.version > v.version);
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 4);
    assert!(calls.iter().all(|c| c.model == "fixture-lead"));
    assert!(calls[0].text.contains("主控设计"));
    assert!(calls[1].text.contains("【主控补齐验收】"));
    assert!(calls[1].text.contains("字面量"));
    assert!(!calls[2].text.contains("missing-field"));
    assert!(calls[3].text.contains("tests/acceptance-1.test.mjs"));
}

#[tokio::test]
async fn invalid_live_proposal_is_atomic_and_never_retries_on_its_own() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"tasks":jobs()}),
            2 => reply("../escape.test.mjs"),
            3 => json!({"cases":[],"passed":true,"commands":[{"program":"no"}]}),
            4 => reply("tests/acceptance-1.test.mjs"),
            _ => panic!("unexpected retry"),
        })
    })
    .await;
    let run = Run::new(s).unwrap();
    dispatch::generate(run.clone(), Default::default())
        .await
        .unwrap();
    let v = run.snapshot();
    assert_eq!(v.status, "plan");
    assert!(v.message.contains("未能补齐"));
    assert_eq!(v.cells[0].task.writes, ["record.mjs"]);
    assert!(v.cells[0].task.criteria.is_empty());
    assert_eq!(log.lock().unwrap().len(), 2);
    assert!(run.decide(None).is_err());
    let first = checklist(&v);
    assert!(
        review::planning::prepare(&run, v.version, first.clone(), None, true)
            .await
            .is_err()
    );
    assert_eq!(run.snapshot().version, v.version);
    assert_eq!(
        serde_json::to_value(checklist(&run.snapshot())).unwrap(),
        serde_json::to_value(&first).unwrap()
    );
    assert!(
        review::planning::prepare(&run, v.version + 1, first.clone(), None, true)
            .await
            .is_err()
    );
    let mut wrong = first.clone();
    wrong[0].task_id = "other".into();
    assert!(
        review::planning::prepare(&run, v.version, wrong, None, true)
            .await
            .is_err()
    );
    run.append_busy.store(true, Ordering::Release);
    assert!(
        review::planning::prepare(&run, v.version, first.clone(), None, true)
            .await
            .is_err()
    );
    run.append_busy.store(false, Ordering::Release);
    assert_eq!(log.lock().unwrap().len(), 3);
    let result = review::planning::prepare(&run, v.version, first, None, true)
        .await
        .unwrap();
    assert_eq!(result.status, "plan");
    assert_eq!(result.cells[0].task.criteria.len(), 1);
    assert_eq!(log.lock().unwrap().len(), 4);
    assert!(run.snapshot().tests.is_empty());
    assert!(run.approve_plan(None, None, v.version, false).is_err());
    assert!(!dir.path().join("record.mjs").exists());
}

#[tokio::test]
async fn restored_plan_keeps_edits_and_requires_separate_authorization_before_real_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.repair = false;
    let log = endpoint(&mut s, |calls| {
        let text = &calls.last().unwrap().text;
        Some(match calls.len() {
            1 => reply("tests/acceptance-1.test.mjs"),
            2 => json!({"summary":"完成实现及异常输入测试","files":[
                {"path":"record.mjs","content":"export function display(r) { return r.name ?? 'empty'; }"},
                {"path":"tests/acceptance-1.test.mjs","content":"import test from 'node:test'; import assert from 'node:assert/strict'; import {display} from '../record.mjs'; test('missing-field',()=>assert.equal(display({}), 'empty'));"}
            ]}),
            3 => json!({"summary":"已核实运行证据"}),
            4 => {
                let row = text.lines().find_map(|l|l.strip_prefix("本轮已确认标准与证据 ")).unwrap();
                let v: Value = serde_json::from_str(row).unwrap();
                json!({"summary":"审查测试与实现","decision":"pass","taskIds":v["allowedTaskIds"],
                    "paths":v["allowedPaths"],"evidenceRefs":v["allowedEvidenceRefs"],"unverified":[]})
            }
            5 => json!({"summary":"交付完成"}),
            _ => panic!("unexpected extra request")
        })
    }).await;
    let mut rows = jobs();
    rows[0].model = 1;
    let run = Run::restore_plan(s, rows).unwrap();
    let v = register(&run).unwrap();
    assert!(log.lock().unwrap().is_empty());
    let mut edits = checklist(&v);
    edits[0].model = 2;
    edits[0].access = Some(Access::Write);
    edits[0].accept = "缺少姓名时看到空态，保留手工要求".into();
    let id = edits[0].task_id.clone();
    let next = flow_acceptance(v.id.clone(), v.version, edits, Some("node".into()), true)
        .await
        .unwrap();
    assert_eq!(next.status, "plan");
    assert_eq!(next.version, next.acceptance_revision);
    assert_eq!(next.case_test.as_deref(), Some("node"));
    assert_eq!(run.spec.test, "static");
    assert_eq!(next.cells[0].task.task_id, id);
    assert_eq!(next.cells[0].task.model, 2);
    assert_eq!(next.cells[0].task.access, Some(Access::Write));
    assert!(next.cells[0].task.accept.contains("手工要求"));
    assert!(!dir.path().join("tests").exists());
    assert!(next.tests.is_empty());
    assert_eq!(log.lock().unwrap().len(), 1);
    let restored: View = serde_json::from_value(serde_json::to_value(&next).unwrap()).unwrap();
    assert!(restored.case_test.is_none());
    assert_ne!(
        evidence::spec_version(&run.spec, &restored),
        evidence::spec_version(&run.spec, &next)
    );
    run.decide(None).unwrap();
    let child = run.clone();
    let work = tokio::spawn(async move { execute(&child).await });
    let wait = tokio::time::timeout(Duration::from_secs(12), async {
        loop {
            let v = run.snapshot();
            if v.status != "working" {
                break v;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(wait.status, "testApproval", "{}", wait.message);
    assert!(wait.tests.is_empty() && !dir.path().join("record.mjs").exists());
    assert_eq!(log.lock().unwrap().len(), 2);
    assert!(flow_action(
        v.id.clone(),
        wait.version,
        "test".into(),
        None,
        Some("stale".into()),
        None,
    )
    .await
    .is_err());
    flow_action(
        v.id.clone(),
        wait.version,
        "test".into(),
        None,
        Some(wait.snapshot_id),
        None,
    )
    .await
    .unwrap();
    let delivery = work.await.unwrap();
    assert_eq!(
        delivery.status, "preview",
        "{} {:?}",
        delivery.message, delivery.blockers
    );
    assert_eq!(delivery.tests[0].verified_cases, ["missing-field"]);
    assert!(delivery.cells[2].review.as_ref().unwrap().independent);
    assert!(review::missing(&delivery).is_empty());
    assert!(!dir.path().join("record.mjs").exists());
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 5);
    assert_eq!(calls[0].model, "fixture-lead");
    assert_eq!(calls[1].model, "fixture-writer");
    assert!(calls[1].text.contains("【本批测试用例】"));
    assert!(calls[1].text.contains("不能假定是 JSON"));
    assert!(calls[1].text.contains("手工要求"));
    drop(calls);
    run.commit().unwrap();
    assert!(
        dir.path().join("record.mjs").exists()
            && dir.path().join("tests/acceptance-1.test.mjs").exists()
    );
}

#[tokio::test]
async fn no_case_request_on_ordinary_tasks_and_no_permission_increase_for_tests() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.permission = Access::Write;
    let log = endpoint(&mut s, |_| panic!("no provider request expected")).await;
    let run = Run::restore_plan(s, jobs()).unwrap();
    let v = run.snapshot();
    for test in ["node", "python", "cargo", "anything"] {
        assert!(
            review::planning::prepare(&run, v.version, checklist(&v), Some(test.into()), true)
                .await
                .is_err()
        );
    }
    let mut ordinary = checklist(&v);
    ordinary[0].goal = "改善文字对比度".into();
    ordinary[0].high_risk = true;
    assert!(
        review::planning::prepare(&run, v.version, ordinary.clone(), None, true)
            .await
            .is_err()
    );
    run.decide(Some(ordinary)).unwrap();
    assert!(run.snapshot().case_test.is_none());
    assert!(log.lock().unwrap().is_empty());
}

#[test]
fn failed_required_case_with_zero_passes_offers_only_explicit_revision() {
    let d = tempfile::tempdir().unwrap();
    let spec = spec(d.path());
    let path = "record.test.mjs";
    let mut rows = jobs();
    rows[0].criteria.push(Counterexample {
        case_name: "missing-label".into(),
        source: path.into(),
        input: "{ label: 1 }".into(),
        expected: "empty".into(),
        required: true,
    });
    // The assigned author of the test is different from the implementer.
    rows.insert(1, task(1, 1, &[path]));
    let run = Run::restore_plan(spec, rows).unwrap();
    let mut v = run.snapshot();
    v.stage = 2;
    v.cells[0].attempt = 1;
    v.cells[1].attempt = 1;
    let mut work = run.work.lock().unwrap();
    work.freeze(&checklist(&v)).unwrap();
    let test = r#"import test from 'node:test';
import assert from 'node:assert/strict';
test('missing-label', () => assert.equal(JSON.parse('{ label: 1 }'), 'empty'));"#;
    work.stage(&run.spec, &v.cells[1].task, vec![art(path, test)]).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let mut material = checks::material(&run.spec, &work, &stop).unwrap();
    material.requested = review::requested_cases(&v, &work, v.stage);
    drop(work);
    let mut proof = checks::run("node", v.stage, 1, material, stop);
    assert!(!proof.ok && proof.verified_cases.is_empty() && proof.cases.is_empty());
    assert!(proof.text.contains("测试进程失败") && proof.text.contains("SyntaxError"), "{}", proof.text);
    assert!(!proof.text.contains("file:///"), "{}", proof.text);
    assert!(proof.text.contains("<临时目录>"));
    assert_eq!(proof.failed_cases, ["missing-label"]);
    proof.current = true;
    proof.evidence.run_id = v.id.clone();
    proof.evidence.spec_version = v.spec_version.clone();
    proof.evidence.snapshot_id = v.snapshot_id.clone();
    let issue = Failure::host_test(&v, &proof);
    assert_eq!(issue.kind, FailureKind::Counterexample);
    assert_eq!(issue.paths, [path]);
    assert_eq!(issue.tasks, [v.cells[1].task.task_id.clone()]);
    assert!(!repair::can_rework(&issue));
    v.tests.push(proof.clone());
    repair::hold(&run.spec, &mut v, vec![issue]);
    assert!(v.resolution_actions.iter().any(|s| s == "repair"));
    assert!(v.resolution_actions.iter().any(|s| s == "retest"));
    assert!(!repair::automatic(&run.spec, &v));
    assert_eq!(review::missing(&v), ["missing-label"]);
    assert!(!d.path().join(path).exists());
    proof.current = false;
    assert!(Failure::host_test(&v, &proof).tasks.is_empty());
    proof.current = true;
    proof.evidence.snapshot_id.push_str("-old");
    assert!(Failure::host_test(&v, &proof).tasks.is_empty());
    proof.evidence.snapshot_id = v.snapshot_id.clone();
    proof.failed_cases = vec!["missing-label-unrelated".into()];
    assert!(Failure::host_test(&v, &proof).tasks.is_empty());
}

#[test]
fn a_failure_needs_a_matching_runner_record_not_a_path_or_name_in_a_log() {
    let c = Counterexample {
        case_name: "test_old".into(),
        source: "record.test.mjs".into(),
        input: "{}".into(),
        expected: "empty".into(),
        required: true,
    };
    for (runner, row) in [
        ("node", "✖ test_old (0.522ms)\n✖ test_old (0.522ms)"),
        ("node", "not ok 1 - test_old"),
        ("python", "test_old (test_data.Legacy.test_old) ... ERROR"),
        ("cargo", "test test_old ... FAILED"),
    ] {
        assert!(review::failed(runner, row, &c), "{row}");
    }
    for row in [
        "at record.test.mjs:3:5 test_old",
        "✖ test_old-extra (3ms)",
        "not ok 2 - test_old # TODO",
        "✔ test_old (2ms)\n✖ test_old (2ms)",
        "✖ test_old (nested (3ms)",
        "ℹ pass 0",
    ] {
        assert!(!review::failed("node", row, &c), "{row}");
    }
}

#[test]
fn independent_test_author_gets_only_cases_for_the_current_write_list() {
    let dir = tempfile::tempdir().unwrap();
    let s = spec(dir.path());
    let mut rows = jobs();
    let mut test = task(1, 1, &["edge.test.mjs"]);
    let c = |path: &str, name: &str| Counterexample {
        source: path.into(),
        case_name: name.into(),
        input: "{}".into(),
        expected: "empty".into(),
        required: true,
    };
    rows[0].criteria = vec![
        c("edge.test.mjs", "legacy-missing"),
        c("other.test.mjs", "NOT_MY_CASE"),
    ];
    rows[0].writes.push("other.test.mjs".into());
    test.after = vec![1];
    rows.insert(1, test);
    let run = Run::restore_plan(s, rows).unwrap();
    let view = run.snapshot();
    let mut work = run.work.lock().unwrap();
    work.freeze(&checklist(&view)).unwrap();
    let prompt = worker::context(&run.spec, &view.cells[1].task, &work, &view, "").unwrap();
    assert!(prompt.text.contains("legacy-missing"));
    assert!(!prompt.text.contains("NOT_MY_CASE"));
}

#[tokio::test]
async fn partial_repair_keeps_valid_cases_and_an_existing_file_outside_the_write_set() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("tests")).unwrap();
    let occupied = dir.path().join("tests/acceptance-1.test.mjs");
    fs::write(&occupied, "PRIOR_FILE_MUST_NOT_BE_SENT").unwrap();
    fs::write(dir.path().join("legacy.test.mjs"), "Existing test").unwrap();
    let mut s = spec(dir.path());
    let log = endpoint(&mut s, |_| Some(reply("tests/acceptance-1_1.test.mjs"))).await;
    let mut rows = jobs();
    rows[0].reads.push("legacy.test.mjs".into());
    rows[0].criteria = vec![
        Counterexample::default(),
        Counterexample {
            case_name: "manual-example".into(),
            source: "legacy.test.mjs".into(),
            input: "zero".into(),
            expected: "0".into(),
            required: true,
        },
    ];
    let run = Run::restore_plan(s, rows).unwrap();
    let view = run.snapshot();
    let result = review::planning::prepare(&run, view.version, checklist(&view), None, true)
        .await
        .unwrap();
    let cases = &result.cells[0].task.criteria;
    assert_eq!(cases.len(), 2);
    assert_eq!(cases[0].case_name, "manual-example");
    assert_eq!(cases[1].case_name, "missing-field");
    assert_eq!(cases[1].source, "tests/acceptance-1_1.test.mjs");
    assert_eq!(
        fs::read_to_string(occupied).unwrap(),
        "PRIOR_FILE_MUST_NOT_BE_SENT"
    );
    assert!(!log.lock().unwrap()[0]
        .text
        .contains("PRIOR_FILE_MUST_NOT_BE_SENT"));
}

#[tokio::test]
async fn choosing_and_resetting_a_recipe_is_local_and_does_not_grant_execution() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    let log = endpoint(&mut s, |_| panic!("no call expected")).await;
    let mut rows = jobs();
    rows[0].writes.push("tests/record.test.mjs".into());
    rows[0].criteria =
        serde_json::from_value(reply("tests/record.test.mjs")["cases"][0]["criteria"].clone())
            .unwrap();
    let run = Run::restore_plan(s, rows).unwrap();
    let v = run.snapshot();
    let mut missing = checklist(&v);
    missing[0].criteria.clear();
    let err = review::planning::prepare(&run, v.version, missing, Some("node".into()), false)
        .await
        .err()
        .unwrap();
    assert!(err.contains("未调用模型"));
    let err =
        review::planning::prepare(&run, v.version, checklist(&v), Some("python".into()), false)
            .await
            .err()
            .unwrap();
    assert!(err.contains("不匹配"));
    assert_eq!(v.version, run.snapshot().version);
    let selected =
        review::planning::prepare(&run, v.version, checklist(&v), Some("node".into()), false)
            .await
            .unwrap();
    assert_eq!(selected.test_kind(&run.spec), "node");
    let reset = review::planning::prepare(
        &run,
        selected.version,
        checklist(&selected),
        Some("static".into()),
        false,
    )
    .await
    .unwrap();
    assert_eq!(reset.test_kind(&run.spec), "static");
    assert!(run.decide(None).is_err());
    assert_eq!(run.snapshot().status, "plan");
    assert!(log.lock().unwrap().is_empty());
}

#[test]
fn missing_proof_identifies_the_writer_for_explicit_repair_without_automatic_retry() {
    let dir = tempfile::tempdir().unwrap();
    let mut rows = jobs();
    rows[0].criteria =
        serde_json::from_value(reply("tests/record.test.mjs")["cases"][0]["criteria"].clone())
            .unwrap();
    rows[0].criteria[0].required = true;
    rows.insert(1, task(1, 1, &["tests/record.test.mjs"]));
    let run = Run::restore_plan(spec(dir.path()), rows).unwrap();
    let mut v = run.snapshot();
    v.stage = 3;
    for c in &mut v.cells {
        c.attempt = 1;
    }
    v.cells[3].review = Some(ReviewReport {
        blocker: Some(FailureKind::Counterexample),
        ..Default::default()
    });
    let failure = Failure::review(&v, 3);
    assert_eq!(failure.owner, "主控");
    assert_eq!(failure.tasks, [v.cells[1].task.task_id.clone()]);
    repair::hold(&run.spec, &mut v, vec![failure]);
    assert!(v.resolution_actions.iter().any(|a| a == "repair"));
    assert!(!repair::automatic(&run.spec, &v));
}
