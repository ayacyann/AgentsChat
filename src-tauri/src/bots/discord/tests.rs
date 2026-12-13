use super::*;
use serde_json::json;

#[test]
fn binding_and_routing_only_accept_the_paired_user_and_explicit_channel_mention() {
    let root = tempfile::tempdir().unwrap();
    let store = BotStore::new(root.path().join("bots.db"));
    let mut profile = super::super::templates().remove(0);
    profile.directory = Some(root.path().to_owned());
    let id = store.save_profile(profile).unwrap().id.unwrap();
    let scope = MemoryScope::Bot { id };
    let db = db(&store).unwrap();
    db.execute(
        "INSERT INTO discord_im_bot VALUES(1,'robot','900','900','testbot')",
        [],
    )
    .unwrap();
    let bot = Bot::load(&db).unwrap().unwrap();
    let at = now();
    let nonce = |kind: Kind, code: &str, expiry| {
        db.execute(
            "INSERT OR REPLACE INTO discord_im_pairing VALUES(?1,?2,?3,?4)",
            params![
                kind.key(),
                Sha256::digest(code.as_bytes()).to_vec(),
                expiry,
                scope.key()
            ],
        )
        .unwrap()
    };
    let send = |id: &str,
                sender: &str,
                channel: &str,
                guild: Option<&str>,
                body: &str,
                mentioned: bool| {
        let mentions = if mentioned {
            json!([{"id":"900","bot":true}])
        } else {
            json!([])
        };
        let message = serde_json::from_value::<Incoming>(json!({
            "id": id, "channel_id":channel,"guild_id":guild,"type":0,
            "author":{"id":sender,"username":"tester","bot":false}, "content":body, "mentions":mentions,
            "timestamp":chrono::DateTime::from_timestamp(at, 0).unwrap().to_rfc3339(),
        })).unwrap();
        route(&store, &bot, message, at).unwrap();
    };
    nonce(Kind::Private, "expired", at);
    send("100", "10", "1000", None, "!bind expired", false);
    assert!(binding(&db, Kind::Private).unwrap().is_none());
    nonce(Kind::Private, "private", at + 600);
    send("101", "10", "1000", None, "!bind private", false);
    send("102", "11", "1001", None, "!bind private", false);
    send("103", "11", "1000", None, "wrong account", false);
    send("104", "10", "1001", None, "wrong private chat", false);
    send("105", "10", "1000", None, "private question", false);
    nonce(Kind::Channel, "channel", at + 600);
    send(
        "106",
        "11",
        "2000",
        Some("3000"),
        "<@900> !bind channel",
        true,
    );
    assert!(binding(&db, Kind::Channel).unwrap().is_none());
    send(
        "107",
        "10",
        "2000",
        Some("3000"),
        "<@900> !bind channel",
        false,
    );
    assert!(binding(&db, Kind::Channel).unwrap().is_none());
    send(
        "108",
        "10",
        "2000",
        Some("3000"),
        "<@900> !bind channel",
        true,
    );
    send(
        "109",
        "10",
        "2001",
        Some("3000"),
        "<@900> wrong channel",
        true,
    );
    send(
        "110",
        "10",
        "2000",
        Some("3001"),
        "<@900> wrong server",
        true,
    );
    send(
        "111",
        "11",
        "2000",
        Some("3000"),
        "<@900> wrong sender",
        true,
    );
    send(
        "112",
        "10",
        "2000",
        Some("3000"),
        "ordinary conversation",
        false,
    );
    send(
        "113",
        "10",
        "2000",
        Some("3000"),
        "<@900> channel question",
        true,
    );
    send(
        "113",
        "10",
        "2000",
        Some("3000"),
        "<@900> replayed question",
        true,
    );

    let messages = BotStore::messages(&db, scope).unwrap();
    assert_eq!(
        messages.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
        [
            "[Discord 来信] private question",
            "[Discord 来信] channel question"
        ]
    );
    assert!(messages.iter().all(|m| m.runs[0].read_only
        && m.feishu_session.is_none()
        && m.telegram_session.is_none()));
    assert_ne!(messages[0].runs[0].thread_id, messages[1].runs[0].thread_id);
    let channel = binding(&db, Kind::Channel).unwrap().unwrap();
    assert_eq!(channel.url, "https://discord.com/channels/3000/2000");
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM discord_im_pairing", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}
