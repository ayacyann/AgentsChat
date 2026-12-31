//! An offline plan can re-check evidence, never inherit an execution grant.
use super::*;

fn token(run: &Run, action: &str) -> String {
    match run
        .approve_action(None, None, run.snapshot().version, action)
        .unwrap_err()
    {
        ActionError::External { scope } => scope.id,
        error => panic!("expected explicit external approval: {error:?}"),
    }
}

#[tokio::test]
async fn changed_input_revises_only_affected_tasks_and_invalidates_the_old_click() {
    let project = tempfile::tempdir().unwrap();
    let outside = tempfile::Builder::new()
        .prefix("续跑外部资料-")
        .tempdir()
        .unwrap();
    let external = outside.path().join("外部资料.md");
    let path = external.to_string_lossy().replace('\\', "/");
    fs::write(&external, "OLD_RECORD").unwrap();
    fs::write(project.path().join("stable.txt"), "FIXED").unwrap();
    let mut spec = spec(project.path());
    spec.test = "static".into();
    spec.stages = (1..=5)
        .map(|n| Stage {
            access: Access::Full,
            ..stage(Kind::Analysis, &format!("核对 {n}"))
        })
        .collect();
    let mut tasks = (1..=5)
        .map(|n| Task {
            title: format!("文档 {n}"),
            after: if n > 1 { vec![n - 1] } else { vec![] },
            ..task(n, 2, &[])
        })
        .collect::<Vec<_>>();
    tasks[0].reads = vec!["stable.txt".into()];
    tasks[1].reads = vec![path.clone(), "stable.txt".into()];
    let calls = endpoint(&mut spec, |calls| match calls.len() {
        5 => None,
        n => Some(json!({"summary":format!("REPLY_{n}")})),
    })
    .await;
    let mut old = {
        let run = Run::restore_plan(spec.clone(), tasks).unwrap();
        run.decide_approved(None, Some(&token(&run, "approve")))
            .unwrap();
        let v = execute(&run).await;
        assert_eq!(v.status, "needsAction", "{}", v.message);
        assert_eq!(v.reusable_task_ids.len(), 4);
        let body = serde_json::to_string(&v).unwrap();
        assert!(!body.contains("OLD_RECORD"));
        serde_json::from_str::<View>(&body).unwrap()
    };
    old.status = "interrupted".into();
    let mut tasks: Vec<_> = old.cells.iter().map(|c| c.task.clone()).collect();
    tasks[4].model = 1;
    let restart = |requested: Option<&[String]>| {
        let run = Run::restore_plan(spec.clone(), tasks.clone()).unwrap();
        continuation::attach(&run, old.clone(), requested).unwrap();
        run
    };
    let keep = vec![tasks[0].task_id.clone()];
    fs::write(&external, "NEW_RECORD").unwrap();
    {
        let run = restart(None);
        let plan = run.snapshot();
        assert_eq!(plan.reusable_task_ids.len(), 4);
        assert!(run.work.lock().unwrap().base.is_empty());
        let grant = token(&run, "approve");
        // A token for the smaller scope cannot enable automatic recomputation.
        assert!(matches!(
            run.approve_action(None, Some(&grant), plan.version, "approve_refresh"),
            Err(ActionError::External { .. })
        ));
        assert!(matches!(
            run.decide_approved(None, Some(&grant)),
            Err(ActionError::Revised(_))
        ));
        let revised = run.snapshot();
        assert_eq!(revised.status, "plan");
        assert_eq!(revised.reusable_task_ids, keep);
        assert_eq!(revised.rerun_reasons.len(), 3);
        assert!(revised.rerun_reasons[&tasks[1].task_id].contains("外部资料.md"));
        assert!(!revised.rerun_reasons[&tasks[1].task_id].contains("stable.txt"));
        assert!(revised.rerun_reasons[&tasks[2].task_id].contains("#2"));
        assert!(revised.rerun_reasons[&tasks[3].task_id].contains("引用"));
        assert_eq!(revised.cells[4].task.model, 1);
        assert!(revised
            .cells
            .iter()
            .all(|c| c.evidence.is_none() && c.output.is_empty()));
        assert!(revised.snapshot_id.is_empty() && revised.spec_version.is_empty());
        assert!(revised.implementation.is_none());
        assert!(run.work.lock().unwrap().external_locks.is_empty());
        assert!(run.work.lock().unwrap().base.is_empty());
        assert_eq!(calls.lock().unwrap().len(), 5);
        assert!(run
            .approve_action(None, Some(&grant), plan.version, "approve")
            .is_err());
        assert!(matches!(
            run.decide_approved(None, Some(&grant)),
            Err(ActionError::External { .. })
        ));
        assert_eq!(calls.lock().unwrap().len(), 5);
        run.decide_approved(None, Some(&token(&run, "approve")))
            .unwrap();
        let done = execute(&run).await;
        assert_eq!(done.status, "done", "{}", done.message);
        assert_eq!(done.calls, 4);
        assert!(done.rerun_reasons.is_empty());
        assert_eq!(done.cells[0].output, "REPLY_1");
        assert_eq!(done.cells[1].output, "REPLY_6");
        assert_eq!(done.cells[4].actual, "fixture-lead");
        let calls = calls.lock().unwrap();
        assert!(calls[5].text.contains("NEW_RECORD"));
        assert!(!calls[5].text.contains("OLD_RECORD"));
    }
    {
        // A saved, partially revised plan can only narrow the original set.
        let run = restart(Some(&[
            tasks[0].task_id.clone(),
            tasks[3].task_id.clone(),
            "bogus".into(),
        ]));
        assert_eq!(run.snapshot().reusable_task_ids, keep);
        assert_eq!(calls.lock().unwrap().len(), 9);
    }
    {
        // Opting in permits the known extra analysis calls, not a change
        // of their model, criteria, permissions or external scope.
        let run = restart(None);
        let version = run.snapshot().version;
        let grant = token(&run, "approve_refresh");
        run.approve_action(None, Some(&grant), version, "approve_refresh")
            .unwrap();
        assert!(run
            .approve_action(None, Some(&grant), version, "approve_refresh")
            .is_err());
        let done = execute(&run).await;
        assert_eq!(done.status, "done", "{}", done.message);
        assert_eq!(done.calls, 4);
        assert_eq!(done.cells[0].output, "REPLY_1");
        assert_eq!(done.cells[1].output, "REPLY_10");
        assert_eq!(calls.lock().unwrap().len(), 13);
        assert_eq!(fs::read_to_string(&external).unwrap(), "NEW_RECORD");
    }
}

#[tokio::test]
async fn changed_contract_requires_a_new_approval_even_with_input_refresh() {
    let dir = tempfile::tempdir().unwrap();
    let (mut s, mut tasks) = sample(dir.path());
    s.stages.truncate(2);
    tasks.truncate(2);
    tasks[1].reads.clear();
    let calls = endpoint(&mut s, |calls| {
        (calls.len() == 1).then(|| json!({"summary":"ORIGINAL"}))
    })
    .await;
    let mut old = {
        let run = Run::restore_plan(s.clone(), tasks).unwrap();
        run.decide(None).unwrap();
        execute(&run).await
    };
    old.status = "interrupted".into();
    let original: Vec<_> = old.cells.iter().map(|c| c.task.clone()).collect();
    {
        let mut changed = s.clone();
        changed.stages[0].instruction = "不同的标准".into();
        let run = Run::restore_plan(changed, original.clone()).unwrap();
        continuation::attach(&run, old.clone(), None).unwrap();
        let v = run.snapshot();
        assert!(v.reusable_task_ids.is_empty());
        assert!(v.rerun_reasons[&original[0].task_id].contains("版本"));
        assert_eq!(v.status, "plan");
        assert!(run.work.lock().unwrap().base.is_empty());
    }
    for model in [true, false] {
        let run = Run::restore_plan(s.clone(), original.clone()).unwrap();
        continuation::attach(&run, old.clone(), None).unwrap();
        let mut edited = original.clone();
        if model {
            edited[0].model = 1;
        } else {
            edited[1].goal = "新的要求".into();
        }
        let v = run.snapshot();
        assert!(matches!(
            run.approve_action(Some(edited), None, v.version, "approve_refresh"),
            Err(ActionError::Revised(_))
        ));
        let next = run.snapshot();
        assert_eq!(next.status, "plan");
        assert!(next.reusable_task_ids.is_empty());
        assert!(next.rerun_reasons[&original[0].task_id].contains(if model {
            "通道"
        } else {
            "版本"
        }));
        assert!(next.version > v.version);
        assert!(next.cells.iter().all(|c| c.output.is_empty()));
        assert!(run
            .approve_action(None, None, v.version, "approve")
            .is_err());
        assert!(run
            .approve_action(None, None, next.version, "approve_refresh")
            .is_err());
    }
    {
        let mut forged = old.clone();
        forged.cells[0]
            .evidence
            .as_mut()
            .unwrap()
            .read_fingerprints
            .clear();
        let run = Run::restore_plan(s.clone(), original.clone()).unwrap();
        assert!(continuation::attach(&run, forged, None).is_err());
    }
    {
        fs::rename(
            dir.path().join("source.txt"),
            dir.path().join("renamed.txt"),
        )
        .unwrap();
        let run = Run::restore_plan(s.clone(), original.clone()).unwrap();
        continuation::attach(&run, old.clone(), None).unwrap();
        let loaded = run.snapshot();
        assert!(loaded.reusable_task_ids.is_empty());
        assert!(loaded.rerun_reasons[&original[0].task_id].contains("source.txt"));
        assert!(run.decide(None).is_err());
        let mut corrected = original.clone();
        corrected[0].reads = vec!["renamed.txt".into()];
        run.decide(Some(corrected)).unwrap();
        assert_eq!(run.snapshot().status, "working");
    }
    assert_eq!(calls.lock().unwrap().len(), 2);
}
