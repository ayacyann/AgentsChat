//! Exercise the real scheduler, HTTP transport and validation with an
//! ephemeral loopback endpoint. No configured client, model or project.
use super::*;
use http_body_util::{BodyExt, Full};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response,
};
use hyper_util::rt::TokioIo;
use std::convert::Infallible;
use tokio::net::TcpListener;

#[path = "deliverable_modes.rs"]
mod deliverable_modes;
#[path = "review_delivery.rs"]
mod review_delivery;
#[path = "editor_flow.rs"]
mod editor_flow;
#[path = "continuation_recheck.rs"]
mod continuation_recheck;
#[path = "acceptance_planning.rs"]
mod acceptance_planning;
#[path = "lead_completion.rs"]
mod lead_completion;
#[path = "delivery_choices.rs"]
mod delivery_choices;

#[derive(Clone)]
struct Call {
    model: String,
    text: String,
}

async fn endpoint(
    spec: &mut Spec,
    answer: impl Fn(&[Call]) -> Option<Value> + Send + Sync + 'static,
) -> Arc<Mutex<Vec<Call>>> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    for (i, m) in spec.members.iter_mut().enumerate() {
        m.route.model = ["fixture-lead", "fixture-writer", "fixture-auditor"][i].into();
        m.route.via_magpie = false;
        m.route.base = format!("http://{}/v1", listener.local_addr().unwrap());
        m.route.id = format!("local-{}", m.route.model);
    }
    let log = Arc::new(Mutex::new(Vec::new()));
    let state = log.clone();
    let answer = Arc::new(answer);
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let state = state.clone();
            let answer = answer.clone();
            tokio::spawn(async move {
                let handler = service_fn(move |req: Request<Incoming>| {
                    let state = state.clone();
                    let answer = answer.clone();
                    async move {
                        assert_eq!(req.uri().path(), "/v1/chat/completions");
                        let body = req.collect().await.unwrap().to_bytes();
                        let request: Value = serde_json::from_slice(&body).unwrap();
                        let model = request["model"].as_str().unwrap().to_string();
                        let text = request["messages"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|m| m["content"].as_str().unwrap())
                            .collect::<Vec<_>>()
                            .join("\n");
                        let result = {
                            let mut calls = state.lock().unwrap();
                            calls.push(Call {
                                model: model.clone(),
                                text,
                            });
                            answer(&calls)
                        };
                        let mut builder = Response::builder();
                        let body = match result {
                            Some(result) => json!({"model":model, "choices":[{
                                "message":{"role":"assistant","content":result.to_string()},
                                "finish_reason":if result["fixtureLength"]==true {"length"} else {"stop"}
                            }]}).to_string(),
                            None => {
                                builder = builder.status(503);
                                "fixture unavailable".to_owned()
                            }
                        };
                        Ok::<_, Infallible>(builder.body(Full::new(Bytes::from(body))).unwrap())
                    }
                });
                let _ = http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), handler)
                    .await;
            });
        }
    });
    log
}

async fn execute(run: &Arc<Run>) -> View {
    tokio::time::timeout(
        std::time::Duration::from_secs(40),
        dispatch::execute(run.clone()),
    )
    .await
    .expect("scheduler stalled")
    .unwrap();
    run.public_snapshot()
}

fn sample(dir: &Path) -> (Spec, Vec<Task>) {
    let mut s = spec(dir);
    s.test = "static".into();
    s.goal = "读取资料并核对三处代号".into();
    s.permission = Access::Read;
    s.max_rollback = 1;
    s.stages = vec![
        stage(Kind::Analysis, "开场"),
        stage(Kind::Analysis, "长文"),
        stage(Kind::Analysis, "后续"),
        stage(Kind::Review, "核对"),
        stage(Kind::Summary, "汇总"),
    ];
    let mut tasks = (1..=5)
        .map(|i| task(i, if i == 5 { 1 } else { 2 }, &[]))
        .collect::<Vec<_>>();
    for (i, t) in tasks.iter_mut().enumerate() {
        t.title = format!("CASE_ITEM_{}", i + 1);
        if i > 0 {
            t.after = vec![i];
        }
    }
    fs::write(dir.join("source.txt"), "tiny_start").unwrap();
    let pad = "The amber glass has eight sides and the bay has seven shells.\n".repeat(1400);
    fs::write(
        dir.join("notes.txt"),
        format!("FIRST_A\n{pad}MID_B\n{pad}LAST_C\n"),
    )
    .unwrap();
    tasks[0].reads.push("source.txt".into());
    tasks[1].reads.push("notes.txt".into());
    (s, tasks)
}

#[test]
fn timing_stops_on_every_wait_and_resumes_without_charging_the_wait() {
    let mut v = View::default();
    v.transition_clock("planning", 10);
    v.transition_clock("plan", 60);
    v.transition_clock("working", 5000);
    v.transition_clock("needsAction", 5200);
    assert_eq!((v.elapsed_ms, v.active_since), (250, 0));
    for phase in [
        "paused",
        "testApproval",
        "preview",
        "interrupted",
        "partial",
    ] {
        v.transition_clock(phase, 9000);
        assert_eq!(v.elapsed_ms, 250);
    }
    v.transition_clock("working", 12000);
    v.transition_clock("working", 12100);
    v.transition_clock("done", 12300);
    assert_eq!((v.elapsed_ms, v.active_since), (550, 0));
}

#[tokio::test]
async fn provider_length_is_repaired_and_the_truncated_answer_is_never_handed_off() {
    let d = tempfile::tempdir().unwrap();
    let (mut s, mut tasks) = sample(d.path());
    s.stages.truncate(2);
    tasks.truncate(2);
    tasks[1].reads.clear();
    let log = endpoint(&mut s, |calls| {
        Some(match calls.len() {
            1 => json!({"fixtureLength":true,"summary":"PARTIAL_MUST_NOT_LEAK"}),
            2 => json!({"summary":"VERIFY_AFTER_LENGTH"}),
            _ => json!({"summary":"COMPLETE_TEXT"}),
        })
    })
    .await;
    let run = Run::restore_plan(s, tasks).unwrap();
    run.decide(None).unwrap();
    let v = execute(&run).await;
    assert_eq!(v.status, "done", "{:?}", v.message);
    assert_eq!(v.rollback_count, 1);
    assert_eq!(v.calls, 3);
    assert_eq!(v.summary, "COMPLETE_TEXT");
    assert!(v.resolved[0].detail.contains("回复被截断"));
    let calls = log.lock().unwrap();
    assert!(calls[2].text.contains("VERIFY_AFTER_LENGTH"));
    assert!(!calls
        .iter()
        .any(|q| q.text.contains("PARTIAL_MUST_NOT_LEAK")));
}

#[tokio::test]
async fn evidence_based_and_legacy_single_text_rejections_can_return_to_the_author() {
    for legacy in [false, true] {
        let d = tempfile::tempdir().unwrap();
        let (mut s, _) = sample(d.path());
        s.stages = vec![
            stage(Kind::Build, "文字"),
            stage(Kind::Review, "审读"),
            stage(Kind::Summary, "定稿"),
        ];
        let tasks = vec![task(1, 2, &[]), task(2, 1, &[]), task(3, 1, &[])];
        let log=endpoint(&mut s,move |calls| {
            let input=&calls.last().unwrap().text;
            Some(match calls.len() {
                1=>json!({"summary":"DRAFT_A"}),
                2 if legacy=>json!({"approved":false,"summary":"缺少总和"}),
                2=>{
                    let body = input.lines().find_map(|line| line.strip_prefix("本轮已确认标准与证据 ")).unwrap();
                    let data:Value=serde_json::from_str(body).unwrap();
                    let t=&data["tasks"][0];
                    json!({"decision":"rework","summary":"缺少总和","paths":[],"repro":"未找到合计行",
                        "taskIds":[t["taskId"]],"evidenceRefs":[t["evidenceId"]],"unverified":[]})
                }
                3=>json!({"summary":"DRAFT_B"}),
                4=>json!({"approved":true,"summary":"已核对"}),
                _=>json!({"summary":"FINAL_B"}),
            })
        }).await;
        let run = Run::restore_plan(s, tasks).unwrap();
        run.decide(None).unwrap();
        let v = execute(&run).await;
        assert_eq!(v.status, "done", "{}", v.message);
        assert_eq!(v.rollback_count, 1);
        assert_eq!(v.calls, 5);
        assert_eq!(v.cells[0].attempt, 2);
        assert_eq!(v.cells[0].output, "DRAFT_B");
        assert_eq!(v.resolved[0].tasks, [v.cells[0].task.task_id.clone()]);
        let calls = log.lock().unwrap();
        assert!(calls[2].text.contains("缺少总和") && calls[2].model == "fixture-writer");
        assert!(calls[3].text.contains("DRAFT_B") && !calls[3].text.contains("DRAFT_A"));
    }
}

#[tokio::test]
async fn zero_limit_protects_pins_write_permission_and_dependent_operations() {
    for pinned in [true, false] {
        let d = tempfile::tempdir().unwrap();
        let (mut s, mut tasks) = sample(d.path());
        s.max_rollback = 0;
        s.permission = Access::Write;
        s.stages = vec![
            stage(Kind::Analysis, "读取"),
            stage(Kind::Build, "候选"),
            stage(Kind::Summary, "交付"),
        ];
        tasks.truncate(3);
        tasks[0].reads = vec!["notes.txt".into()];
        tasks[1].reads.clear();
        tasks[1].writes = vec!["unverified.txt".into()];
        tasks[2].model = 1;
        if pinned {
            s.stages[0].pinned = 2;
        } else {
            s.members[0].access = Access::Read;
        }
        let log = endpoint(&mut s, |calls| {
            let c = calls.last().unwrap();
            Some(receipt(c, c.model == "fixture-writer"))
        })
        .await;
        let run = Run::restore_plan(s, tasks).unwrap();
        run.decide(None).unwrap();
        let v = execute(&run).await;
        assert!(v.main_takeover, "{}", v.message);
        assert_eq!(v.rollback_count, 0);
        assert_eq!(v.cells[1].attempt, 0);
        assert_eq!(v.cells[1].state, "unverified");
        if pinned {
            assert_eq!(v.cells[0].task.model, 2);
            assert!(v.cells[1].note.contains("前置"));
        } else {
            assert_eq!(v.cells[0].task.model, 1);
            assert!(v.cells[1].note.contains("权限"));
        }
        assert_eq!(v.cells[2].attempt, 1);
        assert_eq!(v.cells[2].state, "unverified");
        assert_ne!(v.status, "done");
        assert!(v.summary.contains("阶段交付报告"));
        assert!(v.changes.is_empty() && !d.path().join("unverified.txt").exists());
        assert_eq!(log.lock().unwrap().last().unwrap().model, "fixture-lead");
    }
}

#[tokio::test]
async fn ambiguous_send_requires_confirmation_and_switches_member_memory_both_ways() {
    let d = tempfile::tempdir().unwrap();
    let (mut s, mut tasks) = sample(d.path());
    s.stages.truncate(3);
    tasks.truncate(3);
    tasks[1].reads.clear();
    let log = endpoint(&mut s, |calls| match calls.len() {
        1 => Some(json!({"summary":"AUTHENTIC_FIRST"})),
        2 | 3 => None,
        _ => Some(json!({"summary":"CONFIRMED_FOLLOWUP"})),
    })
    .await;
    let run = Run::restore_plan(s, tasks).unwrap();
    for (member, history) in run
        .spec
        .members
        .iter()
        .zip(["LEAD_ONLY_HISTORY", "WRITER_ONLY_HISTORY"])
    {
        run.remember_agent_turn(
            &Run::context_key(member),
            &member.label,
            "assistant",
            &member.route.model,
            history,
        );
    }
    run.decide(None).unwrap();
    for (step, model) in [1, 2].into_iter().enumerate() {
        let v = execute(&run).await;
        assert_eq!(v.status, "needsAction", "{}", v.message);
        assert!(v.resolution_actions.iter().any(|a| a == "continue"));
        assert_eq!(v.active_since, 0);
        assert_eq!(v.rollback_count, 0);
        assert_eq!(v.cells[0].attempt, 1);
        assert_eq!(v.cells[1].state, "failed");
        assert_eq!(v.calls, step + 2);
        assert_eq!(log.lock().unwrap().len(), step + 2);
        assert!(v.summary.contains("AUTHENTIC_FIRST") && v.summary.contains("尚未执行"));
        let assignment =
            |idx: usize, model| HashMap::from([(v.cells[idx].task.task_id.clone(), model)]);
        let mut held = run.view.lock().unwrap();
        for bad in [assignment(0, 1), assignment(1, 99)] {
            assert!(repair::prepare_assigned(&run, &mut held, "continue", &[], &bad).is_err());
            assert_eq!(held.status, "needsAction");
        }
        repair::prepare_assigned(&run, &mut held, "continue", &[], &assignment(1, model)).unwrap();
        assert!(held.active_since > 0 && held.summary.is_empty());
        assert!(
            repair::prepare_assigned(&run, &mut held, "continue", &[], &assignment(1, model))
                .is_err()
        );
    }
    let result = execute(&run).await;
    assert_eq!(result.status, "done", "{}", result.message);
    assert_eq!(result.calls, 5);
    assert_eq!(result.cells[0].attempt, 1);
    let calls = log.lock().unwrap();
    assert_eq!(calls[2].model, "fixture-lead");
    assert!(calls[2].text.contains("LEAD_ONLY_HISTORY"));
    assert!(!calls[2].text.contains("WRITER_ONLY_HISTORY"));
    assert_eq!(calls[3].model, "fixture-writer");
    assert!(calls[3].text.contains("WRITER_ONLY_HISTORY"));
    assert!(!calls[3].text.contains("LEAD_ONLY_HISTORY"));
}

#[tokio::test]
async fn offline_continue_checks_the_ledger_scope_inputs_and_result_before_skipping_a_call() {
    let d = tempfile::tempdir().unwrap();
    let (mut s, mut tasks) = sample(d.path());
    s.stages.truncate(2);
    tasks.truncate(2);
    tasks[1].reads.clear();
    let log = endpoint(&mut s, |calls| match calls.len() {
        1 => Some(json!({"summary":"KEEP_THIS"})),
        2 => None,
        _ => Some(json!({"summary":"RESUMED"})),
    })
    .await;
    let mut old = {
        let run = Run::restore_plan(s.clone(), tasks).unwrap();
        run.decide(None).unwrap();
        let held = execute(&run).await;
        assert_eq!(held.status, "needsAction");
        assert_eq!(held.reusable_task_ids, [held.cells[0].task.task_id.clone()]);
        serde_json::from_slice::<View>(&serde_json::to_vec(&held).unwrap()).unwrap()
    };
    old.status = "interrupted".into();
    let mut tasks: Vec<Task> = old.cells.iter().map(|c| c.task.clone()).collect();
    tasks[1].model = 1;
    let reopen = || Run::restore_plan(s.clone(), tasks.clone()).unwrap();
    let mut forged = old.clone();
    forged.cells[0].output = "INJECTED".into();
    assert!(continuation::attach(&reopen(), forged, None).is_err());
    let mut wrong = old.clone();
    wrong.room_id = uuid::Uuid::new_v4().to_string();
    assert!(continuation::attach(&reopen(), wrong, None).is_err());
    {
        fs::write(d.path().join("source.txt"), "a different baseline").unwrap();
        let run = reopen();
        continuation::attach(&run, old.clone(), None).unwrap();
        assert!(run.decide(None).is_err());
        assert_eq!(run.snapshot().status, "plan");
        assert_eq!(run.snapshot().calls, 0);
    }
    fs::write(d.path().join("source.txt"), "tiny_start").unwrap();
    let run = reopen();
    continuation::attach(&run, old.clone(), None).unwrap();
    assert_eq!(run.snapshot().status, "plan");
    assert_eq!(log.lock().unwrap().len(), 2);
    run.decide(None).unwrap();
    let result = execute(&run).await;
    assert_eq!(result.status, "done", "{}", result.message);
    assert_eq!(result.calls, 1);
    assert_eq!(result.source_run_id, old.id);
    assert_eq!(result.cells[0].output, "KEEP_THIS");
    assert_ne!(result.cells[0].evidence, old.cells[0].evidence);
    assert_eq!(result.cells[1].output, "RESUMED");
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[2].text.contains("KEEP_THIS") && !calls[2].text.contains("tiny_start"));
    assert_eq!(calls[2].model, "fixture-lead");
}

#[tokio::test]
async fn continued_report_retains_verified_gaps_and_rejects_changes_to_them() {
    let d = tempfile::tempdir().unwrap();
    let (mut s, mut tasks) = sample(d.path());
    s.stages.truncate(2);
    tasks.truncate(2);
    tasks[1].reads.clear();
    let log = endpoint(&mut s, |calls| match calls.len() {
        1 => Some(json!({"summary":"KEPT_FACT","gaps":["MISSING_SOURCE"]})),
        2 => None,
        _ => Some(json!({"summary":"CONTINUED"})),
    }).await;
    let mut old = {
        let run = Run::restore_plan(s.clone(), tasks).unwrap();
        run.decide(None).unwrap();
        let held = execute(&run).await;
        assert_eq!(held.status, "needsAction");
        assert!(held.summary.contains("KEPT_FACT") && held.summary.contains("MISSING_SOURCE"));
        serde_json::from_slice::<View>(&serde_json::to_vec(&held).unwrap()).unwrap()
    };
    old.status = "interrupted".into();
    let reopen = || Run::restore_plan(s.clone(), old.cells.iter().map(|c| c.task.clone()).collect()).unwrap();
    for forged in [vec![],vec!["changed".into()]] {
        let mut edited = old.clone();
        edited.cells[0].gaps = forged;
        assert!(continuation::attach(&reopen(), edited, None).is_err());
    }
    let run = reopen();
    continuation::attach(&run, old, None).unwrap();
    run.decide(None).unwrap();
    let result = execute(&run).await;
    assert_eq!(result.status, "done");
    assert_eq!(result.calls, 1);
    assert_eq!(result.cells[0].gaps, ["MISSING_SOURCE"]);
    assert!(result.summary.contains("CONTINUED") && result.summary.contains("MISSING_SOURCE"));
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[2].text.contains("MISSING_SOURCE") && calls[2].text.contains("KEPT_FACT"));
}

fn receipt(call: &Call, reject: bool) -> Value {
    let txt = &call.text;
    if txt.contains("【宿主传输协议】") {
        let mut checks = ["START", "MID", "END"].map(|name| {
            txt.split_once(&format!("<AC-{name}:"))
                .unwrap()
                .1
                .split_once('>')
                .unwrap()
                .0
                .to_string()
        });
        if txt.contains("【分段提取】") {
            let markers = ["FIRST_A", "MID_B", "LAST_C"]
                .into_iter()
                .filter(|m| txt.contains(m))
                .collect::<Vec<_>>()
                .join(",");
            return json!({"checks":checks, "complete":true, "answer":format!("NOTES {markers}")});
        }
        if reject {
            checks[2] = "invalid".into();
        }
        let full = ["FIRST_A", "MID_B", "LAST_C"]
            .iter()
            .all(|m| txt.contains(m));
        let summary = if reject {
            "REJECTED_NOT_FOR_USE"
        } else {
            "VERIFIED_ABC"
        };
        return json!({"checks":checks,"complete":full,"answer":{"summary":summary}});
    }
    if txt.contains("【宿主审查协议】") {
        return json!({"summary":"REVIEWED", "approved":true});
    }
    let summary = if txt.contains("tiny_start") {
        "FIRST_RESULT"
    } else if txt.contains("VERIFIED_ABC") {
        "ACCEPTED_SUMMARY"
    } else {
        "QUALIFIED_WITH_GAP"
    };
    json!({"summary":summary})
}

#[tokio::test]
async fn gaps_and_a_targeted_read_are_delivered_once_without_replaying_the_extraction() {
    let dir = tempfile::tempdir().unwrap();
    let (mut s, tasks) = sample(dir.path());
    let split_at = fs::read_to_string(dir.path().join("notes.txt")).unwrap().find("MID_B").unwrap() - 500;
    let log = endpoint(&mut s, move |calls| {
        let q = calls.last().unwrap();
        let mut result = receipt(q, false);
        if q.text.contains("【分段汇总】") {
            let answer = if q.text.contains("已补读 notes.txt") {
                json!({"summary":"确认首中尾三项。","gaps":["原始实验数据未提供，无法复算"]})
            } else {
                json!({"summary":"首尾已确认，补核中间原文","read":{"path":"notes.txt","offset":split_at}})
            };
            result = json!({"checks":result["checks"],"transportComplete":true,"answer":answer});
        } else if q.text.contains("【宿主审查协议】") {
            result = json!({"summary":"审查已覆盖所有指定章节。","decision":"findings",
                "gaps":["附录没有逐次测量记录"]});
        } else if q.text.contains("CASE_ITEM_5") {
            // Deliberately omit the two negative findings in the last answer.
            result = json!({"summary":"现有结论已汇总"});
        }
        Some(result)
    }).await;
    let run = Run::restore_plan(s, tasks).unwrap();
    run.decide(None).unwrap();
    let view = execute(&run).await;
    assert_eq!(view.status, "done", "{} {:?}", view.message, view.events.iter().map(|e|&e.text).collect::<Vec<_>>());
    assert_eq!(view.rollback_count, 0);
    assert!(!view.main_takeover && view.failures.is_empty() && view.changes.is_empty());
    assert!(view.cells.iter().all(|c| c.attempt == 1 && c.state == "done"));
    assert!(view.cells[1].output.contains("确认首中尾三项"));
    assert!(view.cells[1].responses.iter().any(|r|r.kind=="read" && r.text.contains("补核中间原文") && !r.accepted));
    assert_eq!(view.cells[3].review.as_ref().unwrap().decision, "findings");
    assert!(view.summary.contains("现有结论已汇总") && view.summary.contains("原始实验数据未提供") && view.summary.contains("附录没有逐次测量记录"));
    assert!(view.message.contains("待核验"));
    let calls = log.lock().unwrap();
    assert_eq!(calls.len(), view.calls);
    let merges = calls.iter().enumerate().filter(|(_,q)|q.text.contains("【分段汇总】")).collect::<Vec<_>>();
    assert_eq!(merges.len(), 2);
    assert_eq!(merges[0].0 + 1, merges[1].0);
    assert!(merges[0].1.text.contains("transportComplete") && merges[0].1.text.contains("gaps"));
    assert!(!merges[0].1.text.contains("指定提取项未找到，必须将 complete"));
    assert!(merges[1].1.text.contains("已补读 notes.txt") && merges[1].1.text.contains("首尾已确认，补核中间原文"));
    assert!(merges[1].1.text.matches("MID_B").count() >= 2, "the exact requested window plus verified notes");
    assert!(calls[merges[1].0+1].text.contains("原始实验数据未提供"));
    assert_eq!(view.events.iter().filter(|e| e.text.contains("复用已核对的分段记录")).count(), 1);
}

#[test]
fn findings_cannot_approve_changes_bypass_audit_or_trigger_invalid_reads() {
    let dir = tempfile::tempdir().unwrap();
    let (s, tasks) = sample(dir.path());
    let run = Run::restore_plan(s.clone(), tasks).unwrap();
    let mut view = run.snapshot();
    let task = view.cells[3].task.clone();
    let work = run.work.lock().unwrap();
    let parse = |value:Value|worker::decode(&s,&task,&work,&value.to_string());
    let result = parse(json!({"decision":"pass","summary":"已审查","gaps":["缺失证据"]})).unwrap();
    let worker::Outcome::Done(done) = result else {panic!()};
    let report = done.review.unwrap();
    assert_eq!(report.decision,"findings");
    assert!(review::assess(&s,&view,&task,report.clone()).unwrap().blocker.is_none());
    let mut strict = task.clone();
    strict.independent_required = true;
    assert!(review::assess(&s,&view,&strict,report.clone()).unwrap().blocker.is_some());
    view.cells[0].task.writes.push("change.md".into());
    assert!(review::assess(&s,&view,&task,report).unwrap().blocker.is_some());
    for reply in [
        json!({"decision":"findings","summary":"没有具体缺口"}),
        json!({"decision":"findings","summary":"无","gaps":[" "]}),
        json!({"approved":true,"summary":"通过","gaps":["缺失"]}),
        json!({"decision":"pass","summary":"核对","read":{"path":"source.txt","offset":0}}),
        json!({"summary":"核对","read":{"path":"outside.txt","offset":0}}),
    ] {
        assert!(parse(reply).is_err());
    }
    assert!(worker::decode(&s,&view.cells[0].task,&work,
        r#"{"summary":"只写说明","gaps":["材料缺失"]}"#).is_err());
}

#[tokio::test]
async fn retry_splits_finer_and_transfers_all_remaining_tasks_without_replaying_success() {
    for reject in ["once", "until_lead", "always", "missing"] {
        let dir = tempfile::tempdir().unwrap();
        let (mut s, tasks) = sample(dir.path());
        let log = endpoint(&mut s, move |calls| {
            let last = calls.last().unwrap();
            let bad = match reject {
                "once" => {
                    calls
                        .iter()
                        .filter(|q| q.text.contains("【分段汇总】"))
                        .count()
                        == 1
                }
                "until_lead" => last.model != "fixture-lead",
                "missing" => false,
                _ => true,
            };
            let mut result = receipt(last, bad);
            if reject == "missing"
                && last.model != "fixture-lead"
                && last.text.contains("【分段汇总】")
            {
                result["complete"] = json!(false);
                result["answer"] = json!({"summary":"REJECTED_NOT_FOR_USE"});
            }
            Some(result)
        })
        .await;
        let run = Run::restore_plan(s, tasks).unwrap();
        run.decide(None).unwrap();
        let v = execute(&run).await;
        let calls = log.lock().unwrap();
        let trace = v.events.iter().map(|e| &e.text).collect::<Vec<_>>();
        assert_eq!(v.rollback_count, 1, "{trace:?}");
        assert_eq!(v.main_takeover, reject != "once", "{trace:?}");
        assert_eq!(v.calls, calls.len());
        assert_eq!(v.cells[0].attempt, 1);
        assert_eq!(v.cells[0].output, "FIRST_RESULT");
        assert_eq!(v.cells[1].attempt, match reject { "once" => 2, "always" => 4, _ => 3 });
        assert_eq!(v.cells[1].repairs, v.cells[1].attempt - 1);
        assert!(calls
            .iter()
            .all(|q| !q.text.contains("REJECTED_NOT_FOR_USE")));
        let mut lengths = vec![];
        let mut size = 0;
        for q in calls.iter() {
            if q.text.contains("【分段提取】") {
                size += 1;
            }
            if q.text.contains("【分段汇总】") {
                lengths.push(size);
                size = 0;
            }
        }
        assert_eq!(lengths.len(), v.cells[1].attempt);
        assert!(lengths[0] >= 2);
        if reject == "missing" {
            assert!(lengths.windows(2).all(|p| p[1] > p[0]), "{lengths:?}");
        } else {
            assert_eq!(
                lengths[1], 0,
                "repeat only the merge when a code is wrong: {lengths:?}"
            );
            if v.main_takeover {
                assert!(lengths[2] > lengths[0], "re-extract after a model switch");
            }
        }
        if v.main_takeover {
            assert!(v.cells[1..].iter().all(|c| c.task.model == 1));
            let first = calls
                .iter()
                .position(|q| q.model == "fixture-lead")
                .unwrap();
            assert!(calls[first..].iter().all(|q| q.model == "fixture-lead"));
            assert!(calls[first..]
                .iter()
                .any(|q| q.text.contains("【宿主审查协议】")));
        }
        assert!(v.cells[2..].iter().all(|c| c.attempt == 1), "{trace:?}");
        assert_eq!(v.active_since, 0);
        if reject == "always" {
            assert_eq!(v.lead_corrections.len(), 1);
            assert_eq!(lengths[3], 0, "reuse verified notes for the final correction");
            assert_eq!(v.status, "partial", "{trace:?}");
            assert!(v.summary.contains("FIRST_RESULT") && v.summary.contains("QUALIFIED_WITH_GAP"));
            assert!(
                v.summary.contains("未完成与待核验") && !v.summary.contains("REJECTED_NOT_FOR_USE")
            );
            assert_eq!(v.cells[1].state, "failed");
            assert!(v.cells[2..].iter().all(|c| c.state == "unverified"));
            assert!(v.terminal() && !v.files_applied);
            assert_eq!(v.reusable_task_ids, [v.cells[0].task.task_id.clone()]);
        } else {
            assert_eq!(v.status, "done", "{trace:?}");
            assert_eq!(v.cells[1].output, "VERIFIED_ABC");
            assert!(v.summary.contains("ACCEPTED_SUMMARY"));
            assert!(v.failures.is_empty());
            assert_eq!(
                v.resolved.len(),
                v.rollback_count + usize::from(v.main_takeover)
            );
        }
    }
}
