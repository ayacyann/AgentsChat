use super::*;

#[test]
fn tibo_pst_uses_the_original_post_day() {
    let row = serde_json::json!({"events":[{"provider":"codex","kind":"tease","sourceAccount":"@thsottiaux",
        "announcedAt":"2026-12-02T04:46:02.000Z", "sourceUrl":"https://x.com/thsottiaux/status/2127647342405054646",
        "summary":"Global reset tomorrow around 4pm PST."}]});
    let event = Feed::DidReset.parse(&row).unwrap().remove(0);
    assert_eq!(beijing(event.at), "2026-12-01 14:13");
    assert_eq!(beijing(event.expected.unwrap()), "2026-12-02 08:00");
    assert!(!event.completed);
}

fn fixture() -> (tempfile::TempDir, BotStore, BotProfile) {
    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let template = store
        .workspace()
        .unwrap()
        .templates
        .into_iter()
        .find(|p| p.reset_radar.is_some())
        .unwrap();
    let profile = store.save_profile(template).unwrap();
    (root, store, profile)
}

fn messages(store: &BotStore, profile: &BotProfile) -> Vec<BotMessage> {
    BotStore::messages(
        &store.connect().unwrap(),
        MemoryScope::Bot {
            id: profile.id.unwrap(),
        },
    )
    .unwrap()
}

fn ask(store: &BotStore, profile: &BotProfile, prompt: &str) -> String {
    let id = Uuid::new_v4();
    for _ in 0..2 {
        store
            .send(BotMessageInput {
                id,
                scope: MemoryScope::Bot {
                    id: profile.id.unwrap(),
                },
                text: prompt.into(),
                attachments: vec![],
                parallel: false,
                recipients: vec![],
                reply_to: None,
                skill: None,
                report_back: false,
            })
            .unwrap();
    }
    let mut replies = messages(store, profile);
    assert_eq!(replies.iter().filter(|m| m.id == id).count(), 1);
    let message = replies.pop().unwrap();
    assert!(message.runs.is_empty());
    message.radar_reply.unwrap()
}

fn codex(id: &str, kind: &str, text: &str) -> Event {
    Feed::DidReset
        .parse(&serde_json::json!({"events":[{
            "provider":"codex","kind":kind,"sourceAccount":"@thsottiaux",
            "sourceUrl":format!("https://x.com/thsottiaux/status/{id}"),"summary":text
        }]}))
        .unwrap()
        .remove(0)
}

#[test]
fn classifies_separate_kinds_and_rejects_spoofed_links() {
    let claude = serde_json::json!({"provider":"claude","kind":"banked","sourceAccount":"@ClaudeDevs",
        "sourceUrl":"https://x.com/ClaudeDevs/status/2120275296637321476","summary":"Free reset","audience":["Max","Pro"]});
    let mut invalid = claude.clone();
    invalid["sourceUrl"] = "https://x.com/ClaudeDevs/status/2120275296637321476/../../fake".into();
    let mut mismatch = claude.clone();
    mismatch["sourceAccount"] = "@lydiahallie".into();
    let list = Feed::DidReset
        .parse(&serde_json::json!({"events":[null,invalid,mismatch,claude,claude]}))
        .unwrap();
    assert_eq!(list.len(), 1);
    assert!(list[0].line().contains("Max / Pro"));
    assert!(!list[0].completed);
    let google=Feed::Gemini.parse(&serde_json::json!({"events":[{"kind":"reset","author":"@_anshulr",
        "source":"https://x.com/_anshulr/status/2065159034869830019","quote":"Rolling out weekly Gemini quotas"}]})).unwrap();
    assert!(google[0].line().contains("周额度"));
    assert!(google[0].line().contains("正在重置"));
    let id = "2127987172976529572";
    let next = codex(id, "reset", "All done. Tomorrow, we reset again by EOD.");
    assert!(next.completed && next.expected.is_none() && next.label.contains("预告"));
    assert!(!codex(id, "tease", "Maybe a reset?").signal);
    assert!(!codex(id, "reset", "We will reset usage limits tomorrow").completed);
    assert!(Feed::DidReset
        .parse(&serde_json::json!({"events":[]}))
        .is_err());
}

#[test]
fn subscription_seed_restart_dedup_and_private_queries_work_without_a_directory() {
    let (_root, store, mut profile) = fixture();
    assert!(profile.directory.is_none());
    let other = store.save_profile(templates().remove(0)).unwrap();
    let second = store
        .save_profile(store.copy_draft(profile.id.unwrap()).unwrap())
        .unwrap();
    let now = Utc::now().timestamp_millis();
    let old = codex(
        "2127647342405054646",
        "tease",
        "Global reset tomorrow around 4pm PST",
    );
    let snapshot = apply(&store, vec![(Feed::DidReset, Ok(vec![old.clone()]))], now).unwrap();
    assert!(snapshot.changed && snapshot.notices.is_empty());
    assert!(messages(&store, &other).is_empty());
    let store = BotStore::new(store.path.clone());
    assert_eq!(
        due(&store.connect().unwrap(), now + 1).unwrap(),
        vec![Feed::Gemini]
    );
    let completed = codex("2131602423676641488", "reset", "Reset landed.");
    let deliver = |t, events| apply(&store, vec![(Feed::DidReset, Ok(events))], t).unwrap();
    let update = deliver(now + 300_000, vec![completed.clone(), old.clone()]);
    assert_eq!(update.notices.len(), 1);
    assert_eq!(update.notices[0].url, completed.url);
    assert_eq!(messages(&store, &profile).len(), 2);
    assert_eq!(messages(&store, &second).len(), 2);
    assert!(!deliver(now + 600_000, vec![completed.clone()]).changed);
    let history = ask(&store, &profile, "Codex 历史");
    assert!(history.contains("2026-12-02 08:00") && history.contains(&completed.url));
    assert!(!history.contains("Claude Code ·"));
    assert!(ask(&store, &profile, "Codex 上次重置").contains("Reset landed"));
    assert!(!ask(&store, &profile, "Codex 下次重置").contains("Reset landed"));
    let current = codex("2127647342405054646", "reset", "All done");
    assert_eq!(deliver(now + 900_000, vec![current]).notices.len(), 1);
    profile.reset_radar.as_mut().unwrap().products.clear();
    store.save_profile(profile.clone()).unwrap();
    let count = messages(&store, &profile).len();
    deliver(now + 1_200_000, vec![old]);
    assert_eq!(messages(&store, &profile).len(), count);
    assert!(ask(&store, &profile, "同步状态").contains("暂停"));
}

#[test]
fn retry_preserves_history_and_isolates_disabled_products() {
    let (_root, store, mut profile) = fixture();
    let prefs = profile.reset_radar.as_mut().unwrap();
    prefs.products = vec![Product::Codex];
    prefs.desktop = false;
    store.save_profile(profile.clone()).unwrap();
    let db = store.connect().unwrap();
    let now = Utc::now().timestamp_millis();
    assert_eq!(due(&db, now).unwrap(), vec![Feed::DidReset]);
    let old = codex(
        "2127647342405054646",
        "tease",
        "Global reset tomorrow around 4pm PST",
    );
    apply(&store, vec![(Feed::DidReset, Ok(vec![old.clone()]))], now).unwrap();
    let failure = |at| {
        apply(
            &store,
            vec![(Feed::DidReset, Err(anyhow::anyhow!("offline")))],
            at,
        )
        .unwrap()
    };
    assert!(failure(now + 300_000).changed);
    assert!(due(&db, now + 359_000).unwrap().is_empty());
    assert!(!failure(now + 360_000).changed);
    let cached = ask(&store, &profile, "Codex 最近公告");
    assert!(cached.contains("失败") && cached.contains(&old.url));
    let update = apply(
        &store,
        vec![(
            Feed::DidReset,
            Ok(vec![codex("2131602423676641488", "reset", "Reset landed.")]),
        )],
        now + 480_000,
    )
    .unwrap();
    assert!(update.changed && update.notices.is_empty());
    assert!(messages(&store, &profile)
        .last()
        .unwrap()
        .radar_reply
        .as_ref()
        .unwrap()
        .contains("恢复同步"));
    profile.reset_radar.as_mut().unwrap().products.clear();
    store.save_profile(profile).unwrap();
    assert!(due(&db, now + 999_000).unwrap().is_empty());
}

#[tokio::test]
#[ignore = "reads the two public HTTPS feeds, with an isolated temporary Bot database"]
async fn live_public_feeds() {
    let (_root, store, profile) = fixture();
    let update = sync(store.path.clone()).await.unwrap();
    assert!(update.changed && update.notices.is_empty());
    let db = store.connect().unwrap();
    for product in PRODUCTS {
        let cache = Cache::read(&db, product.feed()).unwrap();
        let count = cache.events.iter().filter(|e| e.product == product).count();
        eprintln!("{product:?}: {count} events");
        assert!(cache.checked > 0 && count > 0, "{}", cache.status(product));
    }
    assert_eq!(messages(&store, &profile).len(), 1);
    assert!(!sync(store.path.clone()).await.unwrap().changed);
    assert!(ask(&store, &profile, "最近公告").contains("https://x.com/"));
}

#[test]
fn pause_in_flight_then_resume_seeds_from_cache_without_sending_a_toast() {
    let (_root, store, mut profile) = fixture();
    let now = Utc::now().timestamp_millis();
    let db = store.connect().unwrap();
    assert_eq!(due(&db, now).unwrap().len(), 2);
    profile.reset_radar.as_mut().unwrap().products.clear();
    store.save_profile(profile.clone()).unwrap();
    let news = codex("2131602423676641488", "reset", "Reset landed.");
    let update = apply(&store, vec![(Feed::DidReset, Ok(vec![news]))], now).unwrap();
    assert!(!update.changed && update.notices.is_empty());
    assert!(messages(&store, &profile).is_empty());
    profile
        .reset_radar
        .as_mut()
        .unwrap()
        .products
        .push(Product::Codex);
    store.save_profile(profile.clone()).unwrap();
    store.save_profile(profile.clone()).unwrap();
    assert_eq!(messages(&store, &profile).len(), 1);
    assert!(due(&db, now + 100).unwrap().is_empty());
    let exported = store.export_template(profile.id.unwrap()).unwrap();
    assert_eq!(
        super::super::import_bot_template(exported)
            .unwrap()
            .reset_radar
            .unwrap()
            .products,
        vec![Product::Codex]
    );
}

#[test]
fn equivalent_forecasts_do_not_alert_twice_but_time_changes_do() {
    let mut cache = Cache::default();
    let first = codex(
        "2127647342405054646",
        "tease",
        "Global reset tomorrow around 4pm PST.",
    );
    let mut repeat = first.clone();
    repeat.url = "https://x.com/OpenAIDevs/status/2127647342405054647".into();
    let now = first.at;
    assert_eq!(cache.update(Ok(vec![first, repeat.clone()]), now).len(), 1);
    repeat.expected = repeat.expected.map(|t| t + 3_600_000);
    assert_eq!(cache.update(Ok(vec![repeat]), now + 300_000).len(), 1);
}
