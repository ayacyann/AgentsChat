//! Real scheduler and local HTTP transport. Deliberately reproduce the
//! review-ID mistakes without relying on a model to make a mistake.
use super::*;

fn record(text: &str, prefix: &str) -> Value {
    let row = text.lines().find_map(|l| l.strip_prefix(prefix)).unwrap();
    serde_json::from_str(row).unwrap()
}

const REVIEW: &str = "本轮已确认标准与证据 ";
const ACCEPTANCE: &str = "本轮验收记录 ";

#[tokio::test]
async fn correct_only_the_reference_and_handoff_current_evidence_once() {
    for (analyze_first, write) in [(true, false), (false, false), (true, true), (false, true)] {
        let dir = tempfile::tempdir().unwrap();
        let mut s = spec(dir.path());
        s.test = "static".into();
        s.max_rollback = 0;
        let path = "record.txt";
        fs::write(dir.path().join(path), "BEFORE_736").unwrap();
        let mut tasks = Vec::new();
        let n = usize::from(analyze_first);
        if analyze_first {
            s.stages.insert(0, stage(Kind::Analysis, "分析"));
            s.delivery_mode = Some(DeliveryMode::AnalyzeThenImplement);
            tasks.push(task(1, 1, &[]));
        } else {
            s.delivery_mode = Some(DeliveryMode::Implement);
            s.report_source_id = uuid::Uuid::new_v4().to_string();
            s.report_text = "HISTORY_START\n".to_owned() + &"依据\n".repeat(250) + "HISTORY_END";
            ledger::register(
                &View {
                    id: s.report_source_id.clone(),
                    project_id: s.project_id.clone(),
                    room_id: s.room_id.clone(),
                    ..Default::default()
                },
                &s.root,
            )
            .unwrap();
            ledger::end(&s.report_source_id).unwrap();
        }
        let mut writer = task(n + 1, 2, &[path]);
        writer.goal = "AUTHOR_GOAL_891".into();
        let mut test = task(n + 2, 1, &[]);
        test.reads.push(path.into());
        let mut review = task(n + 3, 1, &[]);
        let mut lead = task(n + 4, 1, &[]);
        if !analyze_first {
            lead.reads.push(path.into());
        }
        test.task_id = uuid::Uuid::new_v4().to_string();
        review.task_id = uuid::Uuid::new_v4().to_string();
        let test_id = test.task_id.clone();
        let reviewer_id = review.task_id.clone();
        tasks.extend([writer, test, review, lead]);

        let log = endpoint(&mut s, move |calls| {
            let text = &calls.last().unwrap().text;
            Some(match calls.len() - n {
                0 => json!({"summary":"ANALYSIS_729"}),
                1 => json!({"summary":"已生成候选","files":[{"path":path,"content":"AFTER_321"}]}),
                2 => json!({"summary":"已核对静态检查"}),
                3 => {
                    let scope = record(text, REVIEW);
                    let writer = &scope["tasks"][n];
                    let bad = if analyze_first {
                        json!([reviewer_id])
                    } else {
                        json!([writer["taskId"], test_id])
                    };
                    json!({"summary":"REVIEW_OK","decision":"pass","taskIds":bad,
                        "paths":[path],"evidenceRefs":scope["allowedEvidenceRefs"],
                        "unverified":["未验证运行时行为"]})
                }
                _ => json!({"summary":"ACCEPTANCE_DONE","notes":["仅静态核对","仅静态核对"]}),
            })
        })
        .await;
        let run = Run::restore_plan(s, tasks).unwrap();
        run.approve_plan(None, None, run.snapshot().version, !analyze_first && write).unwrap();
        if analyze_first {
            let waiting = execute(&run).await;
            assert_eq!(waiting.status, "implementationApproval");
            assert_eq!(waiting.calls, 1);
            assert_eq!(fs::read_to_string(dir.path().join(path)).unwrap(), "BEFORE_736");
            run.authorize_implementation(&mut run.view.lock().unwrap(), write).unwrap();
        }
        let v = execute(&run).await;
        assert_eq!(v.status, "preview", "{} {:?}", v.message, v.blockers);
        assert_eq!((v.calls, v.rollback_count), (4 + n, 0));
        assert!(v
            .cells
            .iter()
            .all(|c| c.state == "done" && c.attempt == 1 && c.corrections == 0));
        let author = &v.cells[n];
        let test = &v.cells[n + 1];
        let reviewer = &v.cells[n + 2];
        let report = reviewer.review.as_ref().unwrap();
        assert_eq!(report.decision, "pass");
        assert_eq!(report.task_ids, [author.task.task_id.clone()]);
        assert_eq!(report.unverified, ["未验证运行时行为"]);
        assert_eq!(
            report.original_task_ids.last().unwrap(),
            if analyze_first {
                &reviewer.task.task_id
            } else {
                &test.task.task_id
            }
        );
        assert!(v.events.iter().any(|e| e.text.contains("校正审查对象编号")));
        assert!(v.blockers.is_empty() && v.cells.last().unwrap().gaps.is_empty());
        assert_eq!(v.summary.matches("仅静态核对").count(), 1);
        assert_eq!(v.preview_written, write);
        assert_eq!(
            fs::read_to_string(dir.path().join(path)).unwrap(),
            if write { "AFTER_321" } else { "BEFORE_736" }
        );
        {
            let calls = log.lock().unwrap();
            assert_eq!(calls.len(), 4 + n);
            let check = &calls[n + 1].text;
            assert_eq!(check.matches("BEFORE_736").count(), 1);
            assert_eq!(check.matches("AFTER_321").count(), 1);
            let request = &calls[n + 2].text;
            let scope = record(request, REVIEW);
            assert_eq!(scope["allowedTaskIds"].as_array().unwrap().len(), 1 + n);
            assert_eq!(scope["allowedTaskIds"][n], author.task.task_id);
            assert_eq!(scope["allowedPaths"], json!([path]));
            assert!(
                !request.contains(&reviewer.task.task_id) && !request.contains(&test.task.task_id)
            );
            assert!(request.contains(&v.tests[0].evidence.evidence_id));
            assert_eq!(
                scope["supportingEvidence"][0]["evidenceId"],
                test.evidence.as_ref().unwrap().evidence_id
            );
            assert!(calls[..n + 3]
                .iter()
                .all(|c| !c.text.contains("HISTORY_START")));
            let summary = &calls[n + 3].text;
            let data = record(summary, ACCEPTANCE);
            let confirmation = &data["implementationApproval"];
            assert_eq!(confirmation, &scope["implementationApproval"]);
            assert_eq!(confirmation["mode"], if analyze_first { "analyzeThenImplement" } else { "implement" });
            assert_eq!(confirmation["writeDuringRun"], write);
            assert_eq!(confirmation["writtenToProject"], write);
            assert_eq!(confirmation["accepted"], false);
            for (i, cell) in v.cells.iter().enumerate() {
                let item = if i == n + 3 { &data["currentTask"] } else { &data["tasks"][i] };
                assert_eq!(item["approvedMember"], cell.task.model);
                assert_eq!(item["executingMember"], cell.task.model);
                assert!(item["access"].is_string());
            }
            assert_eq!(scope["currentTask"]["executingMember"], 1);
            assert_eq!(scope["supportingEvidence"][0]["approvedMember"], 1);
            assert_eq!(scope["supportingEvidence"][0]["executingMember"], 1);
            assert!(scope["supportingEvidence"][0].get("taskId").is_none());
            assert!(summary.contains(if write { "授权实施并由宿主" } else { "选择仅生成候选" }));
            assert_eq!(summary.contains("宿主已写入项目源目录"), write);
            assert_eq!(request.contains("宿主已写入项目源目录"), write);
            if analyze_first {
                assert!(!calls[0].text.contains("宿主实施回执"));
                assert!(calls[1].text.contains("用户已在分析完成后通过界面确认本轮分工"));
                assert!(summary.contains("用户已在分析完成后通过界面确认本轮分工"));
            }
            assert_eq!(data["tasks"][n]["goal"], "AUTHOR_GOAL_891");
            assert_eq!(
                data["tasks"][n + 2]["review"]["taskIds"],
                json!([author.task.task_id])
            );
            assert_eq!(
                data["tasks"][n + 2]["review"]["evidenceRefs"],
                scope["allowedEvidenceRefs"]
            );
            assert_eq!(
                data["tests"][0]["evidenceId"],
                v.tests[0].evidence.evidence_id
            );
            assert_eq!(data["tests"][0]["passed"], true);
            assert_eq!(data["snapshotId"], v.snapshot_id);
            assert!(summary.contains("BEFORE_736") && summary.contains("AFTER_321"));
            if analyze_first {
                assert!(calls[1].text.contains("ANALYSIS_729"));
            } else {
                assert_eq!(summary.matches("HISTORY_START").count(), 1);
                assert!(summary.contains("HISTORY_END"));
            }
        }
        run.commit().unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join(path)).unwrap(),
            "AFTER_321"
        );
        run.finish("done", "完成");
    }
}

#[tokio::test]
async fn independent_review_distinguishes_pending_application_from_missing_evidence() {
    let pending = "候选尚未应用，未验证落盘后的文件状态。";
    for (notes, unverified, allow) in [
        (json!([]), json!([pending]), true),
        (json!([pending]), json!([]), true),
        (json!([]), json!([pending, "必需的运行测试未执行"]), false),
        (
            json!([]),
            json!([format!("{pending}仍未验证字段值。")]),
            false,
        ),
        (json!([pending]), json!(["未验证更改范围"]), false),
    ] {
        let scope_note = !notes.as_array().unwrap().is_empty();
        let dir = tempfile::tempdir().unwrap();
        let mut s = spec(dir.path());
        s.test = "static".into();
        s.max_rollback = 0;
        s.delivery_mode = Some(DeliveryMode::Implement);
        let path = "pending.txt";
        let mut test = task(2, 1, &[]);
        test.reads.push(path.into());
        let mut review = task(3, 1, &[]);
        review.independent_required = true;
        review.reads.push(path.into());
        let log = endpoint(&mut s, move |calls| {
            Some(match calls.len() {
                1 => json!({"summary":"提出候选","files":[{"path":path,"content":"NEW"}]}),
                2 => json!({"summary":"静态核对通过"}),
                3 => {
                    let scope = record(&calls.last().unwrap().text, REVIEW);
                    json!({"summary":"已独立核对候选","decision":"pass","taskIds":scope["allowedTaskIds"],
                        "paths":[path],"evidenceRefs":scope["allowedEvidenceRefs"],
                        "unverified":unverified,"notes":notes})
                }
                _ => json!({"summary":"候选已核对"}),
            })
        }).await;
        let run =
            Run::restore_plan(s, vec![task(1, 2, &[path]), test, review, task(4, 1, &[])]).unwrap();
        run.decide(None).unwrap();
        let v = execute(&run).await;
        let cell = &v.cells[2];
        let report = cell.review.as_ref().unwrap();
        assert!(report.independent && !report.legacy);
        assert!(!dir.path().join(path).exists());
        assert_eq!(v.rollback_count, 0);
        assert!(v.cells[..3]
            .iter()
            .all(|c| c.attempt == 1 && c.corrections == 0));
        if allow {
            assert_eq!(v.status, "preview", "{report:?}");
            assert!(report.unverified.is_empty() && report.blocker.is_none());
            assert_eq!(cell.output.matches(pending).count(), 1);
            if scope_note {
                assert!(report.pending_application.is_empty());
            } else {
                assert_eq!(report.pending_application, [pending]);
                assert!(v
                    .events
                    .iter()
                    .any(|e| e.text.contains("已核实候选尚未应用")));
                for fault in 0..10 {
                    let mut prior = v.clone();
                    let mut original = report.clone();
                    original.unverified = std::mem::take(&mut original.pending_application);
                    match fault {
                        0 => prior.preview_written = true,
                        1 => prior.files_applied = true,
                        2 => prior.tests[0].ok = false,
                        3 => prior.tests[0].skipped = true,
                        4 => prior.tests[0].current = false,
                        5 => original.paths.clear(),
                        6 => original.task_ids.clear(),
                        7 => prior.contributions.clear(),
                        8 => original
                            .evidence_refs
                            .retain(|id| id != &v.tests[0].evidence.evidence_id),
                        _ => original
                            .evidence_refs
                            .retain(|id| id != &v.cells[0].evidence.as_ref().unwrap().evidence_id),
                    }
                    let held = review::assess(&run.spec, &prior, &cell.task, original).unwrap();
                    assert!(
                        held.blocker.is_some() && held.pending_application.is_empty(),
                        "{fault}"
                    );
                    assert_eq!(held.unverified[0], pending);
                }
            }
            let calls = log.lock().unwrap();
            assert_eq!(calls.len(), 4);
            assert!(calls[2].text.contains("unverified 仅列"));
            assert!(calls[3].text.contains(pending));
            drop(calls);
            run.commit().unwrap();
            assert_eq!(fs::read_to_string(dir.path().join(path)).unwrap(), "NEW");
            run.finish("done", "完成");
        } else {
            assert_eq!(v.status, "needsAction");
            assert!(report.blocker.is_some() && !report.unverified.is_empty());
            assert_eq!(log.lock().unwrap().len(), 3);
            assert!(run.commit().is_err());
            run.finish("cancelled", "未应用");
        }
    }
}

#[tokio::test]
async fn real_gaps_still_hold_the_candidate_even_with_notes_and_a_passing_review() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = spec(dir.path());
    s.test = "static".into();
    s.delivery_mode = Some(DeliveryMode::Implement);
    let log = endpoint(&mut s, |calls| Some(match calls.len() {
        1=>json!({"summary":"生成候选","files":[{"path":"draft.txt","content":"DRAFT"}]}),
        2=>json!({"summary":"完成静态检查"}),
        3=>json!({"decision":"pass","summary":"候选核对通过"}),
        _=>json!({"summary":"仍缺必需输入","notes":["仅静态检查"],"gaps":["必要的原始清单未提供"]}),
    })).await;
    let run = Run::restore_plan(
        s,
        vec![
            task(1, 2, &["draft.txt"]),
            task(2, 1, &[]),
            task(3, 1, &[]),
            task(4, 1, &[]),
        ],
    )
    .unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "needsAction");
    assert_eq!(log.lock().unwrap().len(), 4);
    assert_eq!(v.cells[3].gaps, ["必要的原始清单未提供"]);
    assert!(v.cells[3].output.contains("仅静态检查"));
    assert!(evidence::blockers(&run.spec, &v)
        .iter()
        .any(|s| s.contains("缺口")));
    assert!(run.commit().is_err());
    assert!(!dir.path().join("draft.txt").exists());
    run.finish("cancelled", "未应用");
}

#[test]
fn mixed_or_stale_sources_cannot_be_repaired_into_approval() {
    let dir = tempfile::tempdir().unwrap();
    let s = spec(dir.path());
    let mut v = View {
        id: "test-run".into(),
        spec_version: "version".into(),
        snapshot_id: "current".into(),
        ..Default::default()
    };
    for name in ["one.txt", "two.txt"] {
        let mut c = Cell::from(task(1, 2, &[name]));
        c.attempt = 1;
        c.state = "done".into();
        c.evidence = Some(Stamp {
            evidence_id: format!("evidence-{name}"),
            accepted: true,
            run_id: v.id.clone(),
            spec_version: v.spec_version.clone(),
            attempt: c.attempt,
            task_id: c.task.task_id.clone(),
            actor: evidence::actor(&s.members[1]),
            ..Default::default()
        });
        v.cells.push(c);
        v.changes.push(Change {
            path: name.into(),
            nature: "add",
            bytes: 8,
            author: 2,
            binary: false,
        });
    }
    let reviewer = Cell::from(task(3, 1, &[])).task;
    let original = ReviewReport {
        decision: "pass".into(),
        task_ids: vec![reviewer.task_id.clone()],
        paths: vec!["one.txt".into()],
        evidence_refs: vec!["evidence-one.txt".into(), "evidence-two.txt".into()],
        ..Default::default()
    };
    let good = review::assess(&s, &v, &reviewer, original.clone()).unwrap();
    assert_eq!(good.task_ids, [v.cells[0].task.task_id.clone()]);
    assert_eq!(good.evidence_refs, original.evidence_refs);
    assert!(good.blocker.is_none());
    for report in [
        ReviewReport {
            paths: vec![],
            ..original.clone()
        },
        ReviewReport {
            paths: vec!["unlisted.txt".into()],
            ..original.clone()
        },
        ReviewReport {
            task_ids: vec![v.cells[1].task.task_id.clone(), reviewer.task_id.clone()],
            ..original.clone()
        },
        ReviewReport {
            task_ids: vec![v.cells[0].task.task_id.clone(), "unknown".into()],
            ..original.clone()
        },
        ReviewReport {
            evidence_refs: vec![],
            ..original.clone()
        },
        ReviewReport {
            evidence_refs: vec!["stale".into()],
            ..original.clone()
        },
        ReviewReport {
            decision: "rework".into(),
            ..original.clone()
        },
        ReviewReport {
            decision: "escalate".into(),
            ..original.clone()
        },
    ] {
        let result = review::assess(&s, &v, &reviewer, report.clone()).unwrap();
        assert_eq!(result.blocker, Some(FailureKind::Clarify));
        assert_eq!(result.task_ids, report.task_ids);
        assert!(result.original_task_ids.is_empty());
        assert_eq!(result.decision, report.decision);
    }
    for stale in 0..6 {
        let mut old = v.clone();
        let c = &mut old.cells[0];
        let stamp = c.evidence.as_mut().unwrap();
        match stale {
            0 => stamp.run_id = "other".into(),
            1 => stamp.spec_version = "old".into(),
            2 => stamp.attempt = 0,
            3 => stamp.accepted = false,
            4 => stamp.actor = "other".into(),
            _ => c.task.enabled = false,
        }
        assert_eq!(
            review::assess(&s, &old, &reviewer, original.clone())
                .unwrap()
                .blocker,
            Some(FailureKind::Clarify)
        );
    }
    let mut strict = reviewer.clone();
    strict.independent_required = true;
    strict.model = 2;
    review::contributed(
        &mut v,
        &task(1, 2, &["one.txt"]),
        &Stamp {
            actor: evidence::actor(&s.members[1]),
            ..Default::default()
        },
        &["one.txt".into()],
    );
    let result = review::assess(&s, &v, &strict, original).unwrap();
    assert_eq!(result.blocker, Some(FailureKind::IndependentReview));
}

#[test]
fn static_check_compares_authorized_baselines_without_exposing_other_files() {
    let (_d, mut s, mut w) = setup();
    s.stages.push(stage(Kind::Test, "静态核对"));
    let mut check = task(2, 1, &[]);
    check.reads = vec!["a.txt".into(), "created.txt".into()];
    w.base
        .insert("a.txt".into(), Some(b"BASELINE_ONLY".to_vec()));
    w.base.insert("created.txt".into(), None);
    w.base
        .insert("other.txt".into(), Some(b"UNLISTED_OLD".to_vec()));
    for (path, text) in [
        ("a.txt", "EDITED_ONLY"),
        ("created.txt", "ADDED_ONLY"),
        ("other.txt", "UNLISTED_NEW"),
    ] {
        w.changes.insert(path.into(), art(path, text));
    }
    let v = View {
        changes: w.list(),
        ..Default::default()
    };
    let prompt = worker::context(&s, &check, &w, &v, "").unwrap().text;
    assert!(prompt.contains("改前\nBASELINE_ONLY"));
    assert!(prompt.contains("新建，原文件不存在"));
    for marker in ["BASELINE_ONLY", "EDITED_ONLY", "ADDED_ONLY"] {
        assert_eq!(prompt.matches(marker).count(), 1);
    }
    assert!(!prompt.contains("UNLISTED_OLD") && !prompt.contains("UNLISTED_NEW"));
}

#[test]
fn summary_excludes_unauthorized_candidates_and_superseded_checks() {
    let (_d, mut s, mut w) = setup();
    s.stages.push(stage(Kind::Summary, "汇总"));
    let lead = task(2, 1, &[]);
    let outside = "E:/fixture-only/private.txt";
    for (path, before, after) in [
        ("a.txt", "FROZEN_A", "OVERLAY_A"),
        ("locked.txt", "PRIVATE_BEFORE", "PRIVATE_AFTER"),
        (outside, "OUTSIDE_BEFORE", "OUTSIDE_AFTER"),
    ] {
        w.base.insert(path.into(), Some(before.as_bytes().to_vec()));
        w.changes.insert(path.into(), art(path, after));
    }
    s.rules.push(Rule {
        path: "locked.txt".into(),
        access: Access::Deny,
    });
    let v = View {
        id: "run".into(),
        spec_version: "v2".into(),
        snapshot_id: "snap".into(),
        changes: w.list(),
        tests: vec![Proof {
            current: true,
            stage: 1,
            ok: true,
            text: "OBSOLETE_LOG".into(),
            evidence: Stamp {
                run_id: "run".into(),
                spec_version: "v1".into(),
                snapshot_id: "snap".into(),
                evidence_id: "OBSOLETE_ID".into(),
                ..Default::default()
            },
            ..Default::default()
        }],
        ..Default::default()
    };
    let prompt = worker::context(&s, &lead, &w, &v, "").unwrap().text;
    assert!(prompt.contains("FROZEN_A") && prompt.contains("OVERLAY_A"));
    for secret in [
        "PRIVATE_BEFORE",
        "PRIVATE_AFTER",
        "OUTSIDE_BEFORE",
        "OUTSIDE_AFTER",
        "OBSOLETE_LOG",
        "OBSOLETE_ID",
    ] {
        assert!(!prompt.contains(secret), "{secret}");
    }
    let spoof = json!({"summary":"pass","decision":"pass","originalTaskIds":["a"]});
    assert!(worker::decode(&s, &lead, &w, &spoof.to_string()).is_err());
    let spoof = json!({"summary":"pass","decision":"pass","pendingApplication":["候选尚未落盘"]});
    assert!(worker::decode(&s, &lead, &w, &spoof.to_string()).is_err());
    assert!(worker::decode(
        &s,
        &task(1, 1, &[]),
        &w,
        r#"{"summary":"x","notes":["隐去缺口"]}"#
    )
    .is_err());
}

#[test]
fn review_with_small_budget_still_sends_the_candidate_and_preserves_target_ids() {
    let (_d, mut s, mut w) = setup();
    s.permission = Access::Write;
    s.stages.push(stage(Kind::Review, "审查"));
    let file = "write-sample.txt";
    let body = "章节🧩\n".repeat(840);
    w.base
        .insert(file.into(), Some(format!("ORIGINAL\n{body}").into_bytes()));
    w.changes
        .insert(file.into(), art(file, &format!("UPDATED\n{body}")));
    let mut v = View {
        changes: w.list(),
        snapshot_id: "a9bc1234".repeat(8),
        ..Default::default()
    };
    let mut author = Cell::from(task(1, 1, &[file]));
    author.state = "done".into();
    author.output = "完成局部替换".into();
    let id = author.task.task_id.clone();
    let proof = uuid::Uuid::new_v4().to_string();
    author.evidence = Some(Stamp {
        accepted: true,
        evidence_id: proof.clone(),
        task_id: id.clone(),
        actor: evidence::actor(&s.members[0]),
        snapshot_id: v.snapshot_id.clone(),
        ..Default::default()
    });
    v.cells.push(author);
    let mut review = task(2, 2, &[]);
    review.after.push(1);
    review.accept = "保留未展示的正文".into();
    let mut msg = worker::context(&s, &review, &w, &v, "").unwrap();
    msg.text.push_str(worker::REVIEW_RESPONSE);
    msg.text.push_str(&dispatch::constrained_agent_request(
        "",
        s.members[1].response_limit,
    ));
    assert!(msg
        .clone()
        .dispatch(vec![], "codex", Some(400), 48)
        .is_err());
    let context::segments::Dispatch::Split(mut sequence) =
        msg.dispatch(vec![], "codex", Some(1800), 48).unwrap()
    else {
        panic!("expected receipts")
    };
    assert!(sequence
        .batches
        .iter()
        .all(|part| part.input.tokens <= 1800));
    assert!(sequence
        .batches
        .iter()
        .any(|part| part.coverage.contains("候选变更")));
    let notes = sequence
        .batches
        .drain(..)
        .map(|_| "核对".to_string())
        .collect();
    let mut end = sequence.combine(notes, false, 48).unwrap();
    if end.is_none() {
        let reduced = sequence
            .batches
            .drain(..)
            .map(|_| "已核对".to_string())
            .collect();
        end = sequence.combine(reduced, false, 48).unwrap();
    }
    let result = end
        .expect("room for a verified row and the review protocol")
        .input;
    assert!(result.tokens <= 1800);
    let text = &result.messages.last().unwrap().content;
    assert!(!id.is_empty() && text.contains(&id) && text.contains(&proof));
    assert!(text.contains("allowedTaskIds") && text.contains("【宿主审查协议】"));
}

#[test]
fn long_acceptance_details_can_be_segmented_without_losing_the_evidence_index() {
    let (_d, mut s, w) = setup();
    s.stages.push(stage(Kind::Summary, "验收"));
    let lead = task(2, 1, &[]);
    let mut v = View::default();
    for n in 0..15 {
        let mut c = Cell::from(task(1, 2, &[]));
        c.task.goal = format!("任务{n}开始{}任务{n}结束", "目标".repeat(500));
        c.task.accept = "验收".repeat(500);
        c.task.criteria = (0..4)
            .map(|k| Counterexample {
                case_name: format!("item-{n}-{k}"),
                input: "条件".repeat(110),
                expected: "结果".repeat(110),
                ..Default::default()
            })
            .collect();
        c.state = "done".into();
        c.evidence = Some(Stamp {
            evidence_id: format!("receipt-{n}"),
            task_id: c.task.task_id.clone(),
            actor: evidence::actor(&s.members[1]),
            accepted: true,
            ..Default::default()
        });
        v.cells.push(c);
    }
    let msg = worker::context(&s, &lead, &w, &v, "").unwrap();
    let data = record(&msg.text, ACCEPTANCE);
    assert_eq!(data["tasks"].as_array().unwrap().len(), 15);
    for (n, cell) in v.cells.iter().enumerate() {
        assert_eq!(data["tasks"][n]["evidenceId"], format!("receipt-{n}"));
        assert_eq!(msg.text.matches(&cell.task.goal).count(), 1);
    }
    assert!(matches!(
        msg.dispatch(vec![], "antigravity", None, 40).unwrap(),
        context::segments::Dispatch::Split(_)
    ));
}
