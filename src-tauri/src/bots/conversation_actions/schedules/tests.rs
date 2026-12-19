use super::*;

fn turn(store: &BotStore, bot: Uuid, text: &str) -> (Binding, MessageLocation) {
    let scope = MemoryScope::Bot { id: bot };
    store
        .send(BotMessageInput {
            id: Uuid::new_v4(),
            scope,
            text: text.into(),
            attachments: vec![],
            reply_to: None,
            report_back: false,
            parallel: false,
            recipients: vec![],
            skill: None,
        })
        .unwrap();
    let db = store.connect().unwrap();
    let run = BotStore::messages(&db, scope)
        .unwrap()
        .pop()
        .unwrap()
        .runs
        .pop()
        .unwrap();
    (
        Binding {
            path: store.path.clone(),
            scope,
            bot,
            run: run.id,
        },
        MessageLocation {
            thread_id: run.thread_id,
            round_id: Uuid::new_v4().to_string(),
            step_id: Some(Uuid::new_v4().to_string()),
        },
    )
}
fn draft() -> Value {
    json!({"name":"每周检查","prompt":"检查项目变更","trigger":{"kind":"interval","minutes":30},"github":false,"notifyOnly":true,"quiet":true})
}
fn card(value: Value) -> Uuid {
    Uuid::parse_str(value["cardId"].as_str().unwrap()).unwrap()
}

#[test]
fn repeated_turns_reuse_confirmed_task_and_changes_require_scoped_confirmation() {
    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let manager = RoundtableManager::open(&root.path().join("roundtable")).unwrap();
    let mut profile = templates().remove(0);
    profile.directory = Some(root.path().to_owned());
    let first = store.save_profile(profile.clone()).unwrap().id.unwrap();
    let other = store.save_profile(profile).unwrap().id.unwrap();
    let (a, s) = turn(&store, first, "每半小时检查项目");
    let pending = card(propose(&a, &s, "propose_routine", draft()).unwrap());
    let (b, t) = turn(&store, first, "再发一次");
    let duplicate = propose(&b, &t, "propose_routine", draft()).unwrap();
    assert_eq!(duplicate["status"], "already_pending");
    assert_eq!(card(duplicate), pending);
    decide(&store, a.scope, pending, Decision::Confirm, &manager).unwrap();
    let report = propose(&b, &t, "list_routines", json!({})).unwrap();
    let id = report["routines"][0]["taskId"].as_str().unwrap();
    assert_eq!(report["lastAction"]["receipt"]["taskId"], id);
    assert_eq!(report["lastAction"]["current"]["enabled"], true);
    assert!(context(&store.connect().unwrap(), a.scope, first, "hi")
        .unwrap()
        .is_empty());
    assert!(
        context(&store.connect().unwrap(), a.scope, first, "设置成功了吗")
            .unwrap()
            .contains(id)
    );
    assert_eq!(
        propose(&b, &t, "propose_routine", draft()).unwrap()["status"],
        "already_exists"
    );
    let (foreign, source) = turn(&store, other, "查看定时任务");
    assert!(
        propose(&foreign, &source, "list_routines", json!({})).unwrap()["routines"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(propose(
        &foreign,
        &source,
        "propose_routine_change",
        json!({"taskId":id,"operation":"pause"})
    )
    .is_err());
    let update = card(
        propose(
            &b,
            &t,
            "propose_routine_change",
            json!({"taskId":id,"operation":"update","trigger":{"kind":"interval","minutes":45}}),
        )
        .unwrap(),
    );
    let db = store.connect().unwrap();
    let routine = || items(&db, a.scope).unwrap().remove(0);
    assert!(matches!(
        routine().trigger,
        AutomationTrigger::Interval { minutes: 30 }
    ));
    decide(&store, b.scope, update, Decision::Confirm, &manager).unwrap();
    assert!(matches!(
        routine().trigger,
        AutomationTrigger::Interval { minutes: 45 }
    ));
    for (op, enabled) in [("pause", false), ("resume", true)] {
        let (binding, source) = turn(&store, first, op);
        let action = card(
            propose(
                &binding,
                &source,
                "propose_routine_change",
                json!({"taskId":id,"operation":op}),
            )
            .unwrap(),
        );
        assert_ne!(routine().enabled, enabled);
        decide(&store, binding.scope, action, Decision::Confirm, &manager).unwrap();
        assert_eq!(routine().enabled, enabled);
        assert_eq!(routine().next_run_at.is_some(), enabled);
        assert_eq!(routine().id.unwrap().to_string(), id);
        assert_eq!(items(&db, a.scope).unwrap().len(), 1);
    }
    let (binding, source) = turn(&store, first, "暂停");
    let action = card(
        propose(
            &binding,
            &source,
            "propose_routine_change",
            json!({"taskId":id,"operation":"pause"}),
        )
        .unwrap(),
    );
    let mut newer = routine();
    newer.name = "手工调整".into();
    routines::update_in(&db, newer).unwrap();
    assert!(decide(&store, binding.scope, action, Decision::Confirm, &manager).is_err());
    assert_eq!(routine().name, "手工调整");
    assert!(routine().enabled);
}

fn old_profile(store: &BotStore, dir: &std::path::Path) -> BotProfile {
    let mut profile = templates().remove(0);
    profile.directory = Some(dir.to_owned());
    profile.agent = Agent::OpenCode;
    profile.permission = None;
    profile.name = "重置雷达小助理".into();
    profile.instructions = "按用户的实际需求正常对话并协助检查公告。".into();
    let id = store.save_profile(profile).unwrap().id.unwrap();
    let db = store.connect().unwrap();
    db.execute(
        "UPDATE bot_profiles SET payload=json_set(payload,'$.resetRadar',json(?1)) WHERE id=?2",
        params![
            r#"{"products":["claude","codex","antigravity"],"desktop":true}"#,
            id.to_string()
        ],
    )
    .unwrap();
    find_profile(&db, id).unwrap().unwrap()
}

#[test]
fn previous_monitor_can_create_resume_and_edit_a_regular_six_hour_task() {
    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let manager = RoundtableManager::open(&root.path().join("roundtable")).unwrap();
    let bot = old_profile(&store, root.path()).id.unwrap();
    let (b, source) = turn(&store, bot, "每隔六小时请检查三个产品的公告");
    let mut input = draft();
    input["name"] = json!("重置雷达监控（每 6 小时）");
    input["prompt"] = json!("检查 didreset.com 和 geminireset.net 上的重置公告。");
    input["trigger"]["minutes"] = json!(360);
    let action = card(propose(&b, &source, "propose_routine", input.clone()).unwrap());
    let db = store.connect().unwrap();
    let proposal = serde_json::to_value(load(&db, b.scope, action).unwrap()).unwrap();
    assert_eq!(proposal["kind"], "routine");
    assert!(items(&db, b.scope).unwrap().is_empty());
    decide(&store, b.scope, action, Decision::Confirm, &manager).unwrap();
    let report = propose(&b, &source, "list_routines", json!({})).unwrap();
    assert!(report.get("radar").is_none());
    assert_eq!(report["routines"].as_array().unwrap().len(), 1);
    let id = report["routines"][0]["taskId"].as_str().unwrap();
    assert_eq!(report["lastAction"]["receipt"]["taskId"], id);
    assert_eq!(report["routines"][0]["trigger"]["minutes"], 360);
    let next = report["routines"][0]["nextRunAt"].as_u64().unwrap();
    assert!(next > now_millis());
    assert_eq!(
        propose(&b, &source, "propose_routine", input).unwrap()["status"],
        "already_exists"
    );
    for op in ["pause", "resume", "update"] {
        let (turn, src) = turn(&store, bot, "调整这个定时任务");
        let mut args = json!({"taskId":id,"operation":op});
        if op == "update" {
            args["trigger"] = json!({"kind":"interval","minutes":120});
        }
        let change = card(propose(&turn, &src, "propose_routine_change", args).unwrap());
        decide(&store, b.scope, change, Decision::Confirm, &manager).unwrap();
        let rows = items(&db, b.scope).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id.unwrap().to_string(), id);
        assert_eq!(rows[0].enabled, op != "pause");
        assert_eq!(rows[0].next_run_at.is_some(), op != "pause");
    }
    assert!(matches!(
        items(&db, b.scope).unwrap()[0].trigger,
        AutomationTrigger::Interval { minutes: 120 }
    ));
    assert!(propose(
        &b,
        &source,
        "propose_routine_change",
        json!({"taskId":"radar","operation":"pause"})
    )
    .is_err());
}

#[test]
fn routine_fires_on_the_same_bot_but_keeps_the_private_conversation_separate() {
    use crate::roundtable_runtime::TurnOutput;
    use crate::runtime::AgentRuntimeKind;
    use std::sync::Arc;

    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let profile = old_profile(&store, root.path());
    let bot = profile.id.unwrap();
    let scope = MemoryScope::Bot { id: bot };
    let sessions = SessionManager::open_at(
        root.path().join("sessions.json"),
        root.path().join("events"),
    )
    .unwrap();
    let observed = Arc::new(Mutex::new(vec![]));
    let calls = observed.clone();
    let manager = RoundtableManager::with_configured_runner(
        &root.path().join("chat.db"),
        Arc::new(move |kind, _, prompt, prior, _, _, _, live| {
            assert_eq!(kind, AgentRuntimeKind::OpenCode);
            let scheduled = live.parallel_read_only;
            calls
                .lock()
                .unwrap()
                .push((scheduled, prompt.to_owned(), prior.is_some()));
            Ok(TurnOutput {
                text: if scheduled {
                    "[[no-update]]".into()
                } else {
                    "普通对话回执".into()
                },
                native_session_id: Some(
                    prior
                        .map(str::to_owned)
                        .unwrap_or_else(|| Uuid::new_v4().to_string()),
                ),
                checks: vec![],
                permissions_limited: false,
                usage: None,
            })
        }),
    )
    .unwrap();
    let complete = |id: Uuid, quiet: bool| {
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        loop {
            let views = store.conversations(scope, &manager, &sessions).unwrap();
            let entry = views.iter().find(|m| m.id == id);
            if entry.is_none() && quiet {
                break;
            }
            let run = &entry.unwrap().runs[0];
            assert!(run.run.error.is_none(), "{:?}", run.run.error);
            if let Some(round) = &run.round {
                if round["status"] == "completed" {
                    assert!(!quiet, "a quiet no-update receipt should have been hidden");
                    assert_eq!(round["steps"][0]["text"], "普通对话回执");
                    break;
                }
            }
            assert!(std::time::Instant::now() < deadline, "turn not completed");
            std::thread::sleep(Duration::from_millis(15));
        }
    };
    let chat = |content: &str| {
        let (_, _) = turn(&store, bot, content);
        let m = BotStore::messages(&store.connect().unwrap(), scope)
            .unwrap()
            .pop()
            .unwrap();
        complete(m.id, false);
        m.runs[0].thread_id.clone()
    };
    let thread = chat("hi");
    let mut db = store.connect().unwrap();
    let tx = db.transaction().unwrap();
    let task = routines::update_in(
        &tx,
        routines::proposed(
            scope,
            bot,
            "重置雷达监控（每 6 小时）".into(),
            "检查指定的公开公告".into(),
            AutomationTrigger::Interval { minutes: 360 },
            false,
            true,
            true,
        ),
    )
    .unwrap();
    tx.commit().unwrap();
    let due = task.next_run_at.unwrap();
    routines::run(&store, scope, task.id.unwrap(), false, due).unwrap();
    let queued = BotStore::messages(&db, scope).unwrap().pop().unwrap();
    assert_ne!(queued.runs[0].thread_id, thread);
    complete(queued.id, true);
    assert_eq!(chat("接着刚才的话题"), thread);
    let calls = observed.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(!calls[0].0 && !calls[0].2 && calls[0].1.contains("用户的消息：\nhi"));
    assert!(calls[1].0 && !calls[1].2 && calls[1].1.contains("检查指定的公开公告"));
    assert!(!calls[2].0 && calls[2].2 && calls[2].1.contains("接着刚才的话题"));
}

#[test]
fn legacy_settings_are_read_only_history_and_all_chat_reaches_the_agent() {
    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let profile = old_profile(&store, root.path());
    let bot = profile.id.unwrap();
    let scope = MemoryScope::Bot { id: bot };
    let workspace = serde_json::to_value(store.workspace().unwrap()).unwrap();
    assert!(workspace.get("radarSchedules").is_none());
    assert!(!workspace.to_string().contains("resetRadar"));
    let mut old_template = serde_json::to_value(BotTemplate::from(profile.clone())).unwrap();
    old_template["resetRadar"] = json!({"products":["claude"],"desktop":true});
    let imported = import_bot_template(old_template.to_string()).unwrap();
    assert_eq!(imported.name, profile.name);
    assert!(serde_json::to_value(&imported)
        .unwrap()
        .get("resetRadar")
        .is_none());
    let db = store.connect().unwrap();
    let message_id = Uuid::new_v4();
    let old = json!({"id":message_id,"text":"","radarReply":"旧版公开公告","createdAt":1,"directory":"","runs":[]});
    db.execute(
        "INSERT INTO bot_messages(scope,id,payload) VALUES(?1,?2,?3)",
        params![scope.key(), message_id.to_string(), old.to_string()],
    )
    .unwrap();
    let old_action = Uuid::new_v4();
    let card = json!({"kind":"radar","run":message_id,"id":old_action,"phase":"pending","minutes":360,"paused":false,
        "operation":"update","expected":"obsolete","source":{"threadId":scope.key(),"roundId":message_id.to_string()}});
    db.execute("INSERT INTO bot_conversation_actions(scope,id,run,key,payload) VALUES (?1,?2,?3,'routine',?4)",
        params![scope.key(),old_action.to_string(),message_id.to_string(),card.to_string()]).unwrap();
    let runner = RoundtableManager::open(&root.path().join("chat.db")).unwrap();
    let sessions = SessionManager::open_at(
        root.path().join("sessions.json"),
        root.path().join("events"),
    )
    .unwrap();
    let view =
        serde_json::to_value(store.conversations(scope, &runner, &sessions).unwrap()).unwrap();
    assert_eq!(view[0]["radarReply"], "旧版公开公告");
    assert!(view[0].get("scheduleCard").is_none());
    assert!(decide(&store, scope, old_action, Decision::Confirm, &runner).is_err());
    for text in [
        "hi",
        "Codex 历史",
        "同步状态",
        "暂停雷达",
        "改成每 6 小时检查一次",
        "设置成功了吗？",
    ] {
        let (binding, location) = turn(&store, bot, text);
        let messages = BotStore::messages(&db, scope).unwrap();
        let last = messages.last().unwrap();
        assert_eq!(last.text, text);
        assert_eq!(last.runs.len(), 1);
        assert!(last.radar_reply.is_none());
        let list = propose(&binding, &location, "list_routines", json!({})).unwrap();
        assert!(list["lastAction"].is_null());
        assert!(list["routines"].as_array().unwrap().is_empty());
    }
    assert!(
        db.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'bot_reset_%'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap()
            == 0
    );
    assert_eq!(store.save_profile(profile).unwrap().id, Some(bot));
    assert!(db
        .query_row(
            "SELECT json_type(payload,'$.resetRadar') IS NULL FROM bot_profiles WHERE id=?1",
            [bot.to_string()],
            |r| r.get::<_, bool>(0)
        )
        .unwrap());
}
