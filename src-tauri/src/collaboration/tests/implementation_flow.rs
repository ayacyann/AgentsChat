use super::*;

const BASE: &str = "alpha\r\nbeta\r\n";

fn supplied(run: &Run, index: usize, change: Option<(&str, &str)>) {
    let mut v = run.view.lock().unwrap();
    let mut w = run.work.lock().unwrap();
    v.cells[index].state = "busy".into();
    let mut stamp = evidence::ticket(&run.spec, &v, &w, index).unwrap();
    if let Some((path, value)) = change {
        let t = &v.cells[index].task;
        w.stage(
            &run.spec,
            t,
            vec![workspace::Artifact {
                author: t.model,
                ..art(path, value)
            }],
        )
        .unwrap();
        evidence::refresh(&mut v, &w);
    }
    stamp.accepted = true;
    stamp.snapshot_id = v.snapshot_id.clone();
    v.cells[index].evidence = Some(stamp);
    v.cells[index].state = "done".into();
}

fn direct(two: bool, write: bool) -> (tempfile::TempDir, Arc<Run>) {
    let (dir, mut spec, _) = setup();
    spec.delivery_mode = Some(DeliveryMode::Implement);
    spec.test = "static".into();
    let mut tasks = vec![task(1, 1, &["a.txt"])];
    if two {
        tasks.push(task(1, 2, &["b.txt"]));
    }
    let run = Run::restore_plan(spec, tasks).unwrap();
    let version = run.snapshot().version;
    run.approve_plan(None, None, version, write).unwrap();
    assert!(run.approve_plan(None, None, version, true).is_err());
    (dir, run)
}

async fn waiting() -> (tempfile::TempDir, Arc<Run>) {
    let (dir, mut spec, _) = setup();
    spec.delivery_mode = Some(DeliveryMode::AnalyzeThenImplement);
    spec.test = "static".into();
    spec.stages.insert(0, stage(Kind::Analysis, "定位"));
    let mut a = task(1, 2, &[]);
    a.reads.push("a.txt".into());
    let run = Run::restore_plan(spec, vec![a, task(2, 1, &["a.txt"])]).unwrap();
    assert!(run
        .approve_plan(None, None, run.snapshot().version, true)
        .is_err());
    run.decide(None).unwrap();
    supplied(&run, 0, None);
    dispatch::execute(run.clone()).await.unwrap();
    let v = run.snapshot();
    assert_eq!(v.status, "implementationApproval");
    assert!(v.cells[1].evidence.is_none() && !v.write_during_run && !v.preview_written);
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
    (dir, run)
}

#[tokio::test]
async fn analysis_requires_fresh_choice_and_can_remain_candidate_only() {
    for write in [false, true] {
        let (dir, run) = waiting().await;
        {
            let mut v = run.view.lock().unwrap();
            run.authorize_implementation(&mut v, write).unwrap();
            assert!(run.authorize_implementation(&mut v, !write).is_err());
            assert!(!run.needs_implementation(&v, 2));
            assert_eq!(v.write_during_run, write);
        }
        supplied(&run, 1, Some(("a.txt", "implemented")));
        run.publish_implementation(&mut run.view.lock().unwrap())
            .unwrap();
        let v = run.snapshot();
        assert_eq!(v.preview_written, write);
        assert!(!v.files_applied && v.accepted_snapshot.is_empty());
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            if write { "implemented" } else { BASE }
        );
        let restored: View = serde_json::from_value(serde_json::to_value(&v).unwrap()).unwrap();
        assert!(
            !restored.write_during_run
                && restored.implementation.is_none()
                && !restored.can_write_held
                && restored.cells.iter().all(|c| c.approved_member.is_none())
        );
        run.finish("cancelled", "取消");
        assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
    }
}

#[tokio::test]
async fn stale_analysis_confirmation_or_changed_file_never_dispatches() {
    let (dir, run) = waiting().await;
    let v = register(&run).unwrap();
    for (version, snapshot) in [
        (v.version, None),
        (v.version, Some("old".into())),
        (v.version + 1, Some(v.snapshot_id.clone())),
    ] {
        assert!(flow_action(
            v.id.clone(),
            version,
            "authorize_implementation".into(),
            None,
            snapshot,
            None,
        )
        .await
        .is_err());
    }
    fs::write(dir.path().join("a.txt"), "external").unwrap();
    assert!(flow_action(
        v.id.clone(),
        v.version,
        "authorize_implementation".into(),
        None,
        Some(v.snapshot_id),
        None,
    )
    .await
    .is_err());
    let after = run.snapshot();
    assert_eq!(after.status, "implementationApproval");
    assert!(
        after.implementation.is_none()
            && !after.write_during_run
            && after.cells[1].evidence.is_none()
    );
    let result = flow_action(v.id, 0, "cancel".into(), None, None, None)
        .await
        .unwrap();
    assert_eq!(result.status, "cancelled");
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "external"
    );
}

#[test]
fn direct_writes_only_the_complete_batch_and_cancel_restores_existing_and_new_files() {
    let (dir, run) = direct(true, true);
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    supplied(&run, 0, Some(("a.txt", "one")));
    run.publish_implementation(&mut run.view.lock().unwrap())
        .unwrap();
    assert_eq!(fs::read_to_string(&a).unwrap(), BASE);
    assert!(!b.exists());
    supplied(&run, 1, Some(("b.txt", "two")));
    for _ in 0..2 {
        run.publish_implementation(&mut run.view.lock().unwrap())
            .unwrap();
    }
    assert_eq!(fs::read_to_string(&a).unwrap(), "one");
    assert_eq!(fs::read_to_string(&b).unwrap(), "two");
    assert!(run.snapshot().preview_written && !run.snapshot().files_applied);
    run.finish("cancelled", "取消");
    assert!(!run.snapshot().preview_written);
    assert!(run.snapshot().summary.contains("已撤回本轮写入"));
    assert_eq!(fs::read_to_string(&a).unwrap(), BASE);
    assert!(!b.exists());
}

#[test]
fn approval_without_live_grant_and_untrusted_writer_cannot_publish() {
    for write in [false, true] {
        let (dir, run) = direct(false, write);
        supplied(&run, 0, Some(("a.txt", "candidate")));
        let mut v = run.view.lock().unwrap();
        if write {
            v.cells[0].evidence.as_mut().unwrap().actor = "wrong".into();
        }
        run.publish_implementation(&mut v).unwrap();
        assert!(!v.preview_written);
        assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
    }
    assert!(implementation::local_targets(&[task(1, 1, &[])]).is_err());
    assert!(implementation::local_targets(&[task(1, 1, &["a.txt", "C:/external.txt"])]).is_err());
}

#[test]
fn external_edits_block_batch_before_writing_and_reverted_preview_cannot_be_accepted() {
    let (dir, run) = direct(true, true);
    supplied(&run, 0, Some(("a.txt", "one")));
    supplied(&run, 1, Some(("b.txt", "two")));
    fs::write(dir.path().join("b.txt"), "external").unwrap();
    assert!(run
        .publish_implementation(&mut run.view.lock().unwrap())
        .is_err());
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
    assert_eq!(
        fs::read_to_string(dir.path().join("b.txt")).unwrap(),
        "external"
    );

    let (dir, run) = direct(false, true);
    supplied(&run, 0, Some(("a.txt", "one")));
    run.publish_implementation(&mut run.view.lock().unwrap())
        .unwrap();
    fs::write(dir.path().join("a.txt"), BASE).unwrap();
    assert!(run.commit().is_err());
    let v = run.snapshot();
    assert!(v.preconditions.iter().any(|p| p.status == "failed"));
    assert!(v.message.contains("未再次写入") && !v.message.contains("未写入文件"));
    assert!(v.accepted_snapshot.is_empty() && !v.files_applied);
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
}

#[tokio::test]
async fn writing_for_clarification_keeps_review_blockers_and_cannot_authorize_twice() {
    let (dir, run) = direct(false, false);
    supplied(&run, 0, Some(("a.txt", "inspect")));
    {
        let mut v = run.view.lock().unwrap();
        for kind in [FailureKind::Permission, FailureKind::Clarify] {
            let f = Failure::new(&v, kind, "需核对界面");
            repair::hold(&run.spec, &mut v, vec![f]);
            assert_eq!(run.can_write_held(&v), matches!(kind, FailureKind::Clarify));
        }
    }
    let v = register(&run).unwrap();
    assert!(v.can_write_held && !v.blockers.is_empty());
    let after = flow_action(
        v.id.clone(),
        v.version,
        "preview_write".into(),
        None,
        Some(v.snapshot_id.clone()),
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "inspect"
    );
    assert_eq!(after.status, "needsAction");
    assert_eq!(after.blockers, v.blockers);
    assert!(after.summary.contains("已") && after.summary.contains("写入本地，尚未验收"));
    assert!(!after.summary.contains("未批准写入"));
    assert!(after.preview_written && !after.files_applied && !after.can_write_held);
    for action in ["apply", "preview_write", "authorize_implementation"] {
        assert!(flow_action(
            v.id.clone(),
            after.version,
            action.into(),
            None,
            Some(v.snapshot_id.clone()),
            None,
        )
        .await
        .is_err());
    }
    flow_action(v.id, 0, "cancel".into(), None, None, None)
        .await
        .unwrap();
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), BASE);
}
