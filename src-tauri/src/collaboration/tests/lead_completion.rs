//! Exercise the live dispatcher and a loopback model. No client or user project.
use super::*;

#[tokio::test]
async fn unsent_batch_resumes_only_after_fresh_allowance_without_losing_prior_work() {
    let dir = tempfile::tempdir().unwrap();
    let (mut s, jobs) = sample(dir.path());
    let log = endpoint(&mut s, |calls| Some(receipt(calls.last().unwrap(), false))).await;
    let run = Run::restore_plan(s, jobs).unwrap();
    run.decide(None).unwrap();
    {
        let mut v = run.view.lock().unwrap();
        v.calls = 62;
        v.main_takeover = true;
    }
    let wait = execute(&run).await;
    assert_eq!(wait.status, "needsAction", "{}", wait.message);
    assert_eq!(wait.resolution_actions, ["continueBudget"]);
    assert_eq!(wait.calls, 63);
    assert_eq!(log.lock().unwrap().len(), 1);
    assert_eq!(wait.cells[1].state, "failed");
    assert_eq!(wait.cells[2].attempt, 0, "no summary of an unsent batch");
    let row = wait.usage.last().unwrap();
    assert_eq!(
        row.budget_reason.as_deref(),
        Some(wait.cells[1].note.as_str())
    );
    let rejected = serde_json::to_value(row).unwrap();
    assert_eq!(rejected["sent"], false);
    assert_eq!(rejected["result"], "rejected");
    {
        let mut v = run.view.lock().unwrap();
        assert!(repair::prepare(&run, &mut v, "continue", &[]).is_err());
        fs::write(dir.path().join("source.txt"), "external").unwrap();
        assert!(repair::prepare(&run, &mut v, "continueBudget", &[]).is_err());
        assert_eq!(v.call_limit(), 64);
        assert_eq!(v.calls, 63);
        fs::write(dir.path().join("source.txt"), "tiny_start").unwrap();
        repair::prepare(&run, &mut v, "continueBudget", &[]).unwrap();
        assert_eq!(v.call_limit(), 127);
        assert_eq!(v.calls, 63);
        assert!(repair::prepare(&run, &mut v, "continueBudget", &[]).is_err());
        assert_eq!(v.call_limit(), 127);
        let offline: View = serde_json::from_value(serde_json::to_value(&**v).unwrap()).unwrap();
        assert_eq!(
            offline.call_limit(),
            64,
            "a transcript cannot grant extra calls"
        );
    }
    let v = execute(&run).await;
    assert_eq!(v.status, "done", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.calls, 62 + log.lock().unwrap().len());
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(v.cells[1].attempt, 2);
    assert_eq!(v.cells[1].output, "VERIFIED_ABC");
    assert!(v.cells[1]
        .responses
        .iter()
        .any(|r| r.kind == "runtime" && !r.accepted));
    assert!(v.resolved.iter().any(repair::budget_block));
    assert!(v.summary.contains("ACCEPTED_SUMMARY"));
    assert!(!v.events.iter().any(|e| e.text.contains("缩小分段范围")));
    assert_eq!(v.reserved_calls, 0);
}

fn valid_review(text: &str) -> Value {
    let row = text
        .lines()
        .find_map(|l| l.strip_prefix("本轮已确认标准与证据 "))
        .unwrap();
    let scope: Value = serde_json::from_str(row).unwrap();
    json!({"summary":"独立复核通过","decision":"pass","taskIds":scope["allowedTaskIds"],
        "paths":scope["allowedPaths"],"evidenceRefs":scope["allowedEvidenceRefs"],"unverified":[]})
}

#[tokio::test]
async fn manual_continue_targets_the_writer_of_a_rejected_delivery_and_discloses_the_lead() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.max_rollback = 0;
    let log = endpoint(&mut s, |calls| {
        let q = calls.last().unwrap();
        Some(match calls.len() {
            1 => json!({"summary":"draft","files":[{"path":"result.txt","content":"incomplete"}]}),
            2 => json!({"summary":"结构核对完成"}),
            3 => {
                let mut result = valid_review(&q.text);
                result["decision"] = json!("rework");
                result["paths"] = json!(["result.txt"]);
                result["taskIds"] = json!([]);
                result["summary"] = json!("原文仍是草案");
                result["repro"] = json!("读取 result.txt 得到 incomplete，要求 finished");
                result
            }
            4 => json!({"summary":"final","files":[{"path":"result.txt","content":"finished"}]}),
            5 => json!({"summary":"新内容已核对"}),
            6 => valid_review(&q.text),
            _ => json!({"summary":"交付完成"}),
        })
    }).await;
    let run = Run::restore_plan(s, vec![
        task(1, 2, &["result.txt"]), task(2, 2, &[]),
        task(3, 1, &[]), task(4, 1, &[]),
    ]).unwrap();
    run.decide(None).unwrap();
    run.view.lock().unwrap().calls = 61;
    let wait = execute(&run).await;
    assert_eq!(wait.status, "needsAction", "{}", wait.message);
    assert_eq!(wait.calls, 64);
    assert_eq!(wait.failures[0].kind, FailureKind::Defect, "{:?}", wait.failures);
    assert!(wait.resolution_actions.iter().any(|s| s == "continueBudget"));
    assert_eq!(wait.resume_models.len(), 4);
    assert_eq!(wait.resume_models[&wait.cells[0].task.task_id], 1);
    assert_eq!(wait.cells[0].task.model, 2);
    {
        let mut v = run.view.lock().unwrap();
        repair::prepare(&run, &mut v, "continueBudget", &[]).unwrap();
        assert!(v.main_takeover && v.resume_models.is_empty());
        assert_eq!(v.cells[0].task.model, 1);
        assert_eq!(v.stage, 1);
    }
    let fresh = execute(&run).await;
    assert_eq!(fresh.cells[0].attempt, 2);
    assert_eq!(log.lock().unwrap()[3].model, "fixture-lead");
    // Both members have written this file. No one can self-certify it.
    assert_eq!(fresh.status, "needsAction", "{:?}", fresh.failures);
    assert!(fresh.failures.iter().any(|f| f.kind == FailureKind::IndependentReview));
    assert!(!dir.path().join("result.txt").exists());
}

#[tokio::test]
async fn lead_completes_unaccepted_writer_and_requests_corrected_independent_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.max_rollback = 0;
    let log = endpoint(&mut s, |calls| {
        let q = calls.last().unwrap();
        Some(match calls.len() {
            1 => json!({"checkpoint":"technical","summary":"无法精确定位原文"}),
            2 => json!({"fixtureLength":true,"summary":"DO_NOT_HAND_OFF"}),
            3 => json!({"summary":"新实现","files":[{"path":"result.txt","content":"finished"}]}),
            4 => json!({"summary":"已核对结构"}),
            5 => json!({"summary":"STALE_CITATION","decision":"pass","evidenceRefs":["obsolete"]}),
            6 => valid_review(&q.text),
            _ => json!({"summary":"交付完成"}),
        })
    })
    .await;
    let run = Run::restore_plan(
        s,
        vec![
            task(1, 2, &["result.txt"]),
            task(2, 2, &[]),
            task(3, 1, &[]),
            task(4, 1, &[]),
        ],
    )
    .unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    let trace = v.events.iter().map(|e| &e.text).collect::<Vec<_>>();
    assert_eq!(v.status, "preview", "{trace:?} {:?}", v.blockers);
    assert!(v.main_takeover && v.rollback_count == 0);
    assert_eq!(v.lead_corrections.len(), 2);
    assert_eq!(v.cells[0].attempt, 3);
    assert_eq!(v.cells[0].task.model, 1);
    assert_eq!(v.cells[1].attempt, 1);
    assert_eq!(v.cells[2].attempt, 2);
    assert!(v.cells[2].review.as_ref().unwrap().independent);
    assert!(v.cells[2]
        .responses
        .iter()
        .any(|r| r.text == "STALE_CITATION" && !r.accepted));
    assert_eq!(v.cells[3].attempt, 1);
    assert!(v.failures.is_empty() && v.blockers.is_empty());
    let requests = log.lock().unwrap();
    assert_eq!(
        requests
            .iter()
            .map(|q| q.model.as_str())
            .collect::<Vec<_>>(),
        [
            "fixture-writer",
            "fixture-lead",
            "fixture-lead",
            "fixture-lead",
            "fixture-writer",
            "fixture-writer",
            "fixture-lead"
        ]
    );
    assert!(requests.iter().all(|q| !q.text.contains("DO_NOT_HAND_OFF")));
    assert!(!requests.last().unwrap().text.contains("STALE_CITATION"));
    drop(requests);
    assert!(!dir.path().join("result.txt").exists());
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("result.txt")).unwrap(),
        "finished"
    );
}

#[tokio::test]
async fn failed_check_and_budget_rejection_reverify_written_files_without_rewriting_them() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("result.txt");
    let mut s = spec(dir.path());
    s.delivery_mode = Some(DeliveryMode::Implement);
    s.test = "static".into();
    let log = endpoint(&mut s, |calls| {
        let q = calls.last().unwrap();
        Some(match calls.len() {
            1 => json!({"summary":"written","files":[{"path":"result.txt","content":"new"}]}),
            2 => json!({"summary":"待核对","gaps":["尚无必测证据"]}),
            3 => json!({"summary":"复验完成"}),
            4 => valid_review(&q.text),
            _ => json!({"summary":"已核对交付"}),
        })
    })
    .await;
    let run = Run::restore_plan(
        s,
        vec![
            task(1, 1, &["result.txt"]),
            task(2, 1, &[]),
            task(3, 2, &[]),
            task(4, 1, &[]),
        ],
    )
    .unwrap();
    let version = run.snapshot().version;
    run.approve_plan(None, None, version, true).unwrap();
    {
        let mut v = run.view.lock().unwrap();
        v.calls = 62;
        v.main_takeover = true;
    }
    let wait = execute(&run).await;
    assert_eq!(wait.status, "needsAction", "{}", wait.message);
    assert_eq!(wait.calls, 64);
    assert_eq!(wait.resolution_actions, ["continueBudget"]);
    assert_eq!(wait.cells[2].state, "failed");
    assert_eq!(wait.cells[3].attempt, 0);
    assert!(wait.preview_written);
    assert_eq!(fs::read_to_string(&file).unwrap(), "new");
    {
        let mut v = run.view.lock().unwrap();
        // Older runs reached review even after an unsuccessful host check.
        let mut previous = v.tests[0].clone();
        previous.ok = false;
        previous.evidence.accepted = false;
        previous.failure = Some(FailureKind::Clarify);
        previous.text = "旧版全量测试失败".into();
        v.tests[0] = previous.clone();
        let mut failures = vec![Failure::host_test(&v, &previous)];
        failures.append(&mut v.failures);
        repair::hold(&run.spec, &mut v, failures);
        assert_eq!(v.resolution_actions, ["continueBudget"]);
        fs::write(&file, "EXTERNAL").unwrap();
        assert!(repair::prepare(&run, &mut v, "continueBudget", &[]).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "EXTERNAL");
        assert_eq!(v.call_limit(), 64);
        fs::write(&file, "new").unwrap();
        repair::prepare(&run, &mut v, "continueBudget", &[]).unwrap();
        assert_eq!(v.stage, 2);
        assert_eq!(v.cells[1].state, "pending");
        assert!(v.preview_written && !v.tests[0].current);
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        assert_eq!(v.snapshot_id, wait.snapshot_id);
    }
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
    assert_eq!(v.cells[0].attempt, 1);
    assert_eq!(v.cells[1].attempt, 2);
    assert!(v.cells[1].gaps.is_empty());
    assert_eq!(v.tests.len(), 2);
    assert!(v.tests[1].current && v.tests[1].ok && !v.tests[0].ok);
    assert_eq!(log.lock().unwrap().len(), 5);
    assert!(v.preview_written && !v.files_applied);
    run.commit().unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "new");
}
