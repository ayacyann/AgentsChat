use super::*;

fn held(spec: Spec, status: &str) -> Arc<Run> {
    let run = preview_fixture(spec, "a.txt", "candidate\n");
    let mut v = run.view.lock().unwrap();
    let issue = Failure::new(&v, FailureKind::Clarify, "合成检查未通过");
    repair::hold(&run.spec, &mut v, vec![issue]);
    if status == "testApproval" {
        v.set(status, "等待授权");
    }
    drop(v);
    run
}

async fn choose(run: &Arc<Run>, v: &View, action: &str) -> Res<View> {
    settlement::decide(
        run.clone(),
        v.version,
        action.into(),
        Some(v.snapshot_id.clone()),
    )
    .await
}

#[tokio::test]
async fn written_but_unverified_is_final_and_cannot_be_replayed_or_deserialized_as_a_grant() {
    let (dir, spec, _) = setup();
    let run = held(spec, "needsAction");
    let v = run.snapshot();
    let raw = serde_json::to_value(&v).unwrap();
    assert_eq!(raw["deliveryOptions"]["writeCurrent"], true);
    assert!(!raw.to_string().contains("candidate\\n"));
    assert!(serde_json::from_value::<View>(raw)
        .unwrap()
        .delivery_options
        .is_none());
    let mut invalid = v.clone();
    invalid.snapshot_id = "expired".into();
    assert!(choose(&run, &invalid, "deliver_write_local").await.is_err());
    invalid = v.clone();
    invalid.version += 1;
    assert!(choose(&run, &invalid, "deliver_write_local").await.is_err());
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    let end = choose(&run, &v, "deliver_write_local").await.unwrap();
    assert_eq!(end.status, "partial");
    assert!(end.files_applied && end.accepted_snapshot.is_empty() && !end.preview_written);
    assert_eq!(end.deferred_delivery.unwrap().disposition, "written");
    assert!(end.summary.contains("合成检查未通过"));
    assert!(end.tests.is_empty() && !end.failures.is_empty() && end.calls == 0);
    let disk = fs::read_to_string(dir.path().join("a.txt")).unwrap();
    assert_eq!(disk.trim(), "candidate");
    assert!(choose(&run, &v, "deliver_write_local").await.is_err());
    assert_eq!(run.work.lock().unwrap().diff("a.txt").unwrap().after, disk);
    assert!(run.locks.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_waiver_cannot_bypass_permissions_author_receipts_or_external_edits() {
    let (dir, spec, _) = setup();
    let file = dir.path().join("a.txt");
    let run = held(spec, "testApproval");
    let request = run.snapshot();
    run.view.lock().unwrap().cells[0]
        .evidence
        .as_mut()
        .unwrap()
        .accepted = false;
    assert!(choose(&run, &request, "deliver_write_local").await.is_err());
    run.view.lock().unwrap().cells[0]
        .evidence
        .as_mut()
        .unwrap()
        .accepted = true;
    run.work
        .lock()
        .unwrap()
        .changes
        .get_mut("a.txt")
        .unwrap()
        .author = 2;
    assert!(choose(&run, &request, "deliver_write_local").await.is_err());
    run.work
        .lock()
        .unwrap()
        .changes
        .get_mut("a.txt")
        .unwrap()
        .author = 1;
    fs::write(&file, "外部修改保留").unwrap();
    assert!(choose(&run, &request, "deliver_write_local").await.is_err());
    assert_eq!(run.snapshot().status, "testApproval");
    let report = choose(&run, &request, "deliver_report_local")
        .await
        .unwrap();
    assert!(report.summary.contains("未授权，未运行"));
    assert!(report.tests.is_empty() && !report.files_applied);
    assert_eq!(fs::read_to_string(file).unwrap(), "外部修改保留");
}

#[tokio::test]
async fn previous_authorized_version_survives_a_rejected_repair_but_never_a_conflict() {
    let (dir, spec, _) = setup();
    let run = held(spec, "needsAction");
    let prior = run.snapshot();
    {
        let mut v = run.view.lock().unwrap();
        let mut w = run.work.lock().unwrap();
        settlement::preserve(&run.spec, &v, &mut w);
        w.changes.clear();
        v.cells[0].evidence = None;
        v.cells[0].state = "failed".into();
        v.cells[0].note = "返工交接不完整".into();
        evidence::refresh(&mut v, &w);
        assert_eq!(
            w.diff(":before-repair:a.txt").unwrap().after.trim(),
            "candidate"
        );
    }
    let mut view = run.snapshot();
    assert!(view.changes.is_empty());
    assert!(choose(&run, &view, "deliver_previous_local").await.is_err());
    view.snapshot_id = prior.snapshot_id.clone();
    let file = dir.path().join("a.txt");
    fs::write(&file, "keep external").unwrap();
    assert!(choose(&run, &view, "deliver_previous_local").await.is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "keep external");
    assert!(run.work.lock().unwrap().before_repair.is_some());
    fs::write(&file, "alpha\r\nbeta\r\n").unwrap();
    let done = choose(&run, &view, "deliver_previous_local").await.unwrap();
    assert!(done.files_applied && done.deferred_delivery.unwrap().previous);
    assert_eq!(done.cells[0].state, "failed");
    assert_eq!(done.snapshot_id, prior.snapshot_id);
    assert!(done.accepted_snapshot.is_empty());
    assert_eq!(fs::read_to_string(file).unwrap().trim(), "candidate");
    assert!(run.work.lock().unwrap().before_repair.is_none());
}

#[tokio::test]
async fn skip_test_stops_the_awaiting_dispatcher_without_running_or_sending_anything() {
    let dir = tempfile::tempdir().unwrap();
    let mut spec = spec(dir.path());
    spec.stages.truncate(2);
    let calls = endpoint(&mut spec, |_| {
        Some(json!({"summary":"合成交付","files":[
            {"path":"a.txt","content":"done"}
        ]}))
    })
    .await;
    let run = Run::restore_plan(spec, vec![task(1, 1, &["a.txt"]), task(2, 1, &[])]).unwrap();
    run.decide(None).unwrap();
    let child = run.clone();
    let waiting = tokio::spawn(async move { execute(&child).await });
    let view = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let v = run.snapshot();
            if v.status != "working" {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(view.status, "testApproval", "{}", view.message);
    let end = choose(&run, &view, "deliver_report_local").await.unwrap();
    assert_eq!(end.status, "partial");
    assert!(end.summary.contains("本次测试未授权"));
    assert!(waiting.await.unwrap().tests.is_empty());
    assert!(!dir.path().join("a.txt").exists());
    assert_eq!(calls.lock().unwrap().len(), 1);
    assert_eq!(run.snapshot().cells[1].state, "unverified");
}

#[tokio::test]
async fn optional_report_uses_one_lead_call_even_on_exhaustion_and_failure() {
    for valid in [true, false] {
        let (_dir, mut spec, _) = setup();
        let calls = endpoint(&mut spec, move |_| {
            if valid {
                Some(json!({"summary":"合成核验待补，建议复验"}))
            } else {
                Some(json!({"approved":true,"files":[{"path":"a.txt","content":"do not write"}]}))
            }
        })
        .await;
        let run = held(spec, "needsAction");
        run.view.lock().unwrap().calls = 64;
        let view = run.snapshot();
        choose(&run, &view, "deliver_report").await.unwrap();
        let end = tokio::time::timeout(Duration::from_secs(12), async {
            loop {
                let v = run.snapshot();
                if v.terminal() {
                    return v;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(end.status, "partial");
        assert_eq!(end.deferred_delivery.unwrap().by_lead, valid);
        assert_eq!(end.summary.contains("合成核验待补"), valid);
        assert!(end.summary.contains("合成检查未通过"));
        assert!(end.accepted_snapshot.is_empty() && !end.files_applied);
        let log = calls.lock().unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].model, "fixture-lead");
        assert!(!log[0].text.contains("candidate"));
        assert_eq!(end.calls, 65);
        let row = serde_json::to_value(end.usage.last().unwrap()).unwrap();
        assert_eq!(row["purpose"], "delivery-report");
    }
}
