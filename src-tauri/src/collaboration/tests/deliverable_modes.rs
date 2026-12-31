use super::*;

#[test]
fn implementation_requires_an_enabled_writer_and_respects_scope() {
    let (_folder, mut s, work) = setup();
    let mut tasks = [task(1, 1, &[])];
    s.delivery_mode = Some(DeliveryMode::Implement);
    assert!(plan::validate(&s, &work, &mut tasks)
        .unwrap_err()
        .contains("写入文件"));
    tasks[0].writes.push("a.txt".into());
    tasks[0].enabled = false;
    assert!(plan::validate(&s, &work, &mut tasks).is_err());
    tasks[0].enabled = true;
    plan::validate(&s, &work, &mut tasks).unwrap();
    s.delivery_mode = Some(DeliveryMode::Analysis);
    assert!(plan::validate(&s, &work, &mut tasks)
        .unwrap_err()
        .contains("仅分析"));
    tasks[0].writes.clear();
    plan::validate(&s, &work, &mut tasks).unwrap();
    s.permission = Access::Read;
    s.delivery_mode = Some(DeliveryMode::Implement);
    assert!(s.validate().unwrap_err().contains("可写"));
    let run = Run::restore_plan(s, vec![task(1, 1, &["a.txt"])]).unwrap();
    assert_eq!(run.snapshot().status, "plan");
    assert!(run.snapshot().message.contains("无写权限"));
    assert!(run.decide(None).is_err());
    assert_eq!(run.snapshot().calls, 0);
}

#[test]
fn report_does_not_inherit_a_project_test_command_or_old_delivery_defaults() {
    let folder = tempfile::tempdir().unwrap();
    let mut s = spec(folder.path());
    let old = json!({
        "root": s.root, "goal": s.goal, "title": s.title, "members": [], "main": 1,
        "stages": [], "rules": [], "permission": "read", "test": "static"
    });
    let restored: Spec = serde_json::from_value(old).unwrap();
    assert_eq!(restored.delivery_mode, None);
    s.delivery_mode = Some(DeliveryMode::Analysis);
    assert!(s.validate().unwrap_err().contains("静态检查"));
    s.test = "static".into();
    s.validate().unwrap();
    assert!(!local_command::allowed(&s));
    s.stages = vec![
        stage(Kind::Analysis, "诊断"),
        stage(Kind::Test, "测试"),
        stage(Kind::Summary, "结论"),
    ];
    s.report_on_failure = true;
    s.test = "node".into();
    s.validate().unwrap();
}

#[test]
fn requires_real_analysis_before_every_branch_and_tracks_review_totals() {
    let (_folder, mut s, work) = setup();
    s.delivery_mode = Some(DeliveryMode::AnalyzeThenImplement);
    assert!(s.validate().unwrap_err().contains("分析阶段"));
    let mut phase = stage(Kind::Analysis, "现场核对");
    phase.parallel = true;
    s.stages.insert(0, phase);
    s.validate().unwrap();
    let mut tasks = vec![
        task(1, 1, &[]),
        task(1, 2, &[]),
        task(2, 1, &["a.txt"]),
        task(2, 2, &["new.txt"]),
    ];
    tasks[0].reads = vec!["a.txt".into()];
    for _ in 0..2 {
        plan::validate(&s, &work, &mut tasks).unwrap();
        for t in &tasks[2..] {
            assert_eq!(t.after, [1, 2]);
        }
    }
    let labels = deliverable::targets(&work, &tasks);
    assert_eq!(labels["a.txt"], "modify");
    assert_eq!(labels["new.txt"], "add");
    tasks[0].enabled = false;
    tasks[1].enabled = false;
    assert!(plan::validate(&s, &work, &mut tasks)
        .unwrap_err()
        .contains("启用的分析任务"));
    tasks[1].enabled = true;
    tasks[2].access = Some(Access::Read);
    assert!(plan::validate(&s, &work, &mut tasks)
        .unwrap_err()
        .contains("无写权限"));
}

#[test]
fn report_is_reference_only_and_bound_to_the_same_room_and_evidence_version() {
    let (_folder, mut s, work) = setup();
    let id = uuid::Uuid::new_v4().to_string();
    let original = View {
        id: id.clone(),
        project_id: s.project_id.clone(),
        room_id: s.room_id.clone(),
        ..View::default()
    };
    ledger::register(&original, &s.root).unwrap();
    s.delivery_mode = Some(DeliveryMode::Implement);
    s.report_source_id = id.clone();
    assert!(s.validate().is_err());
    s.report_text = "PUBLIC_START\n".to_string() + &"细节".repeat(3100) + "\nPUBLIC_END";
    s.validate().unwrap();
    assert!(ledger::check_report_source(&s).is_err());
    ledger::end(&id).unwrap();
    ledger::check_report_source(&s).unwrap();
    let prompt = plan::prompt(&s, &work);
    assert!(prompt.text.contains("PUBLIC_START") && prompt.text.contains("PUBLIC_END"));
    assert_eq!(prompt.text.matches("PUBLIC_START").count(), 1);
    let version = evidence::spec_version(&s, &original);
    s.report_text.push_str("changed");
    assert_ne!(version, evidence::spec_version(&s, &original));
    s.room_id = uuid::Uuid::new_v4().to_string();
    assert!(ledger::check_report_source(&s).is_err());
    s.room_id = original.room_id;
    s.root.push('x');
    assert!(ledger::check_report_source(&s).is_err());
    s.delivery_mode = Some(DeliveryMode::Analysis);
    assert!(s.validate().is_err());
}

#[tokio::test]
async fn missing_write_is_corrected_then_analysis_reaches_the_writer_before_preview() {
    let (dir, mut s, _) = setup();
    s.test = "static".into();
    s.stages.insert(0, stage(Kind::Analysis, "核对布局"));
    s.delivery_mode = Some(DeliveryMode::AnalyzeThenImplement);
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"tasks":[task(1,1,&[]),task(2,2,&[])]}),
            2 => json!({"tasks":[task(1,1,&[]),task(2,2,&["new.txt"])]}),
            3 => json!({"summary":"LAYOUT_FINDING_742"}),
            _ => json!({"summary":"已生成差异","files":[{"path":"new.txt","content":"adopted"}]}),
        })
    })
    .await;
    let run = Run::new(s).unwrap();
    dispatch::generate(run.clone(), Default::default())
        .await
        .unwrap();
    let proposal = run.snapshot();
    assert_eq!(proposal.status, "plan");
    assert_eq!(proposal.calls, 2);
    assert_eq!(proposal.planned_targets["new.txt"], "add");
    assert_eq!(proposal.cells[1].task.after, [1]);
    let mut edited: Vec<_> = proposal.cells.iter().map(|c| c.task.clone()).collect();
    edited[1].writes.clear();
    assert!(run.decide(Some(edited)).is_err());
    assert_eq!(log.lock().unwrap().len(), 2);
    assert!(!dir.path().join("new.txt").exists());
    run.decide(None).unwrap();
    let waiting = execute(&run).await;
    assert_eq!(waiting.status, "implementationApproval");
    assert_eq!(log.lock().unwrap().len(), 3);
    assert!(waiting.changes.is_empty() && !dir.path().join("new.txt").exists());
    run.authorize_implementation(&mut run.view.lock().unwrap(), false).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{}", v.message);
    assert_eq!(v.changes.len(), 1);
    assert!(!dir.path().join("new.txt").exists());
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 4);
    assert!(calls[0].text.contains("先分析后实施"));
    assert!(calls[1].text.contains("没有写入文件"));
    assert!(calls[3].text.contains("LAYOUT_FINDING_742"));
    drop(calls);
    run.commit().unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("new.txt")).unwrap(),
        "adopted"
    );
    run.finish("done", "完成");
}

#[tokio::test]
async fn the_report_is_planned_once_and_never_conveys_approval() {
    let (dir, mut s, _) = setup();
    s.delivery_mode = Some(DeliveryMode::Implement);
    s.report_source_id = uuid::Uuid::new_v4().to_string();
    s.report_text = "ASSESSMENT_513_OLD 已定位本地样式问题。".into();
    let log = endpoint(&mut s, |calls| {
        Some(if calls.len() == 1 {
            json!({"tasks":[task(1,2,&["new.txt"])]})
        } else {
            json!({"summary":"已实现","files":[{"path":"new.txt","content":"candidate"}]})
        })
    })
    .await;
    let run = Run::new(s).unwrap();
    dispatch::generate(run.clone(), Default::default())
        .await
        .unwrap();
    assert_eq!(log.lock().unwrap().len(), 1);
    assert_eq!(run.snapshot().status, "plan");
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{}", v.message);
    assert_eq!(v.calls, 2);
    assert!(!v.files_applied && !dir.path().join("new.txt").exists());
    let calls = log.lock().unwrap();
    assert!(calls[0].text.contains("ASSESSMENT_513_OLD"));
    assert!(!calls[1].text.contains("ASSESSMENT_513_OLD"));
    drop(calls);
    run.finish("cancelled", "未应用");
}

#[tokio::test]
async fn live_writes_follow_approved_members_and_are_visible_before_the_test_call() {
    let (dir, mut s, _) = setup();
    s.delivery_mode = Some(DeliveryMode::Implement);
    s.stages.push(stage(Kind::Test, "核对实际文件"));
    s.test = "static".into();
    s.parallel = 1;
    let root = dir.path().to_owned();
    let log = endpoint(&mut s, move |calls| {
        let request = calls.last().unwrap();
        let a = root.join("a.txt");
        let b = root.join("b.txt");
        Some(match calls.len() {
            1 | 2 => {
                assert_eq!(fs::read_to_string(a).unwrap(), "alpha\r\nbeta\r\n");
                assert!(!b.exists());
                let (path, value) = if request.model == "fixture-writer" {
                    ("a.txt", "from second")
                } else {
                    ("b.txt", "from first")
                };
                json!({"summary":"实施结果","files":[{"path":path,"content":value}]})
            }
            _ => {
                assert_eq!(fs::read_to_string(a).unwrap(), "from second");
                assert_eq!(fs::read_to_string(b).unwrap(), "from first");
                assert!(request.text.contains("宿主已写入项目源目录，尚未验收"));
                assert!(request.text.contains("批准直接实施计划时通过界面确认本轮分工"));
                json!({"summary":"已核对检查"})
            }
        })
    }).await;
    let mut tasks = vec![task(1, 1, &["a.txt"]), task(1, 2, &["b.txt"]), task(2, 1, &[])];
    tasks[2].reads = vec!["a.txt".into(), "b.txt".into()];
    let run = Run::restore_plan(s, tasks).unwrap();
    let proposal = run.snapshot();
    let mut edited: Vec<_> = proposal.cells.iter().map(|c| c.task.clone()).collect();
    edited[0].model = 2;
    edited[1].model = 1;
    run.approve_plan(Some(edited), None, proposal.version, true).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "preview", "{}", v.message);
    assert_eq!(log.lock().unwrap().len(), 3);
    assert_eq!(v.changes.len(), 2);
    assert!(v.preview_written && !v.files_applied && v.accepted_snapshot.is_empty());
    assert!(v.tests[0].ok && !v.tests[0].skipped && v.tests[0].current);
    run.commit().unwrap();
    let done = run.snapshot();
    assert!(done.files_applied && !done.preview_written && done.accepted_snapshot == v.snapshot_id);
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "from second");
    assert_eq!(fs::read_to_string(dir.path().join("b.txt")).unwrap(), "from first");
}

#[tokio::test]
async fn an_empty_precheck_never_certifies_later_writes() {
    let (folder, mut s, _) = setup();
    s.stages.insert(0, stage(Kind::Test, "实施前核对"));
    s.stages.push(stage(Kind::Test, "核对候选"));
    s.test = "static".into();
    s.delivery_mode = Some(DeliveryMode::Implement);
    let log = endpoint(&mut s, |calls| {
        Some(if calls.len() == 2 {
            json!({"summary":"生成差异","files":[{"path":"new.txt","content":"candidate"}]})
        } else {
            json!({"summary":"已区分实施前与实际候选检查"})
        })
    })
    .await;
    let run = Run::restore_plan(
        s,
        vec![task(1, 1, &[]), task(2, 2, &["new.txt"]), task(3, 1, &[])],
    )
    .unwrap();
    run.decide(None).unwrap();
    let mut result = execute(&run).await;
    assert_eq!(result.status, "preview", "{}", result.message);
    assert_eq!(log.lock().unwrap().len(), 3);
    assert!(result.tests[0].skipped && !result.tests[0].ok);
    assert!(result.tests[1].ok && !result.tests[1].skipped);
    assert!(evidence::blockers(&run.spec, &result).is_empty());
    result.tests[1].skipped = true;
    result.tests[1].ok = false;
    assert!(!evidence::blockers(&run.spec, &result).is_empty());
    assert!(!folder.path().join("new.txt").exists());
    run.finish("cancelled", "未应用");
}

#[tokio::test]
async fn empty_static_check_is_not_a_pass_and_unchanged_output_is_not_implementation() {
    for write in [false, true] {
        let (d, mut s, _) = setup();
        s.stages.push(stage(Kind::Test, "静态检查"));
        s.test = "static".into();
        s.delivery_mode = Some(if write {
            DeliveryMode::Implement
        } else {
            DeliveryMode::Analysis
        });
        let log = endpoint(&mut s, move |calls| {
            Some(if calls.len() == 1 && write {
                json!({"summary":"没有修改","files":[{"path":"a.txt","content":"alpha\nbeta\n"}]})
            } else {
                json!({"summary":"结论"} )
            })
        })
        .await;
        let tasks = vec![
            task(1, 2, if write { &["a.txt"] } else { &[] }),
            task(2, 1, &[]),
        ];
        let run = Run::restore_plan(s, tasks).unwrap();
        run.decide(None).unwrap();
        let result = execute(&run).await;
        assert_eq!(
            result.status,
            if write { "partial" } else { "done" },
            "{}",
            result.message
        );
        assert!(result.changes.is_empty() && !result.files_applied);
        assert!(
            result.tests[0].skipped && !result.tests[0].ok && !result.tests[0].evidence.accepted
        );
        assert!(result.events.iter().any(|e| e.text.contains("无候选文件")));
        assert!(log
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .text
            .contains("未执行静态检查"));
        assert_eq!(
            fs::read_to_string(d.path().join("a.txt")).unwrap(),
            "alpha\r\nbeta\r\n"
        );
    }
}
