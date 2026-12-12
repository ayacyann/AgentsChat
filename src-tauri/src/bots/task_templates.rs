//! Reusable task instructions are separate from Bot profile templates. A
//! template is inert text, never an implicit attachment, grant or dispatch.
use super::*;

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS bot_task_templates (
        scope TEXT NOT NULL, id TEXT NOT NULL, updated INTEGER NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (scope, id)
    );
    CREATE INDEX IF NOT EXISTS bot_task_templates_updated
        ON bot_task_templates (scope, updated DESC);
";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TemplateInput {
    id: Uuid,
    expected_revision: Option<u32>,
    title: String,
    prompt: String,
    source_message_id: Option<Uuid>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskTemplate {
    id: Uuid,
    title: String,
    prompt: String,
    source_message_id: Option<Uuid>,
    revision: u32,
    updated_at: i64,
}

fn list(store: &BotStore, scope: MemoryScope) -> Result<Vec<TaskTemplate>> {
    let db = store.connect()?;
    scope.validate(&db)?;
    list_json(
        &db,
        "SELECT payload FROM bot_task_templates WHERE scope=?1 ORDER BY updated DESC, id",
        [scope.key()],
    )
}

fn read(db: &Connection, scope: MemoryScope, id: Uuid) -> Result<Option<TaskTemplate>> {
    let payload: Option<String> = db
        .query_row(
            "SELECT payload FROM bot_task_templates WHERE scope=?1 AND id=?2",
            params![scope.key(), id.to_string()],
            |row| row.get(0),
        )
        .optional()?;
    Ok(payload.as_deref().map(serde_json::from_str).transpose()?)
}

fn save(store: &BotStore, scope: MemoryScope, mut input: TemplateInput) -> Result<TaskTemplate> {
    clean_text(&mut input.title, 80, "模板名称")?;
    clean_text(&mut input.prompt, 12_000, "任务指令")?;
    let mut db = store.connect()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    scope.validate(&tx)?;
    if let MemoryScope::Group { id } = scope {
        ensure!(
            !find_group(&tx, id)?.context("群聊不存在")?.archived,
            "请先恢复已归档的群聊"
        );
    }
    let previous = read(&tx, scope, input.id)?;
    let revision = if let Some(old) = previous {
        ensure!(
            old.source_message_id == input.source_message_id,
            "任务模板来源不能更改"
        );
        if old.title == input.title && old.prompt == input.prompt {
            return Ok(old);
        }
        ensure!(
            input.expected_revision == Some(old.revision),
            "模板已经更新，请刷新后再编辑"
        );
        old.revision.checked_add(1).context("模板版本号超限")?
    } else {
        ensure!(input.expected_revision.is_none(), "模板已删除，请重新收藏");
        if let Some(source) = input.source_message_id {
            let exists: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM bot_messages WHERE scope=?1 AND id=?2)",
                params![scope.key(), source.to_string()],
                |row| row.get(0),
            )?;
            ensure!(exists, "原消息不在当前会话中");
        }
        1
    };
    let template = TaskTemplate {
        id: input.id,
        title: input.title,
        prompt: input.prompt,
        source_message_id: input.source_message_id,
        revision,
        updated_at: chrono::Utc::now().timestamp_millis(),
    };
    tx.execute(
        "INSERT INTO bot_task_templates(scope,id,updated,payload) VALUES (?1,?2,?3,?4)
         ON CONFLICT(scope,id) DO UPDATE SET updated=excluded.updated, payload=excluded.payload",
        params![
            scope.key(),
            template.id.to_string(),
            template.updated_at,
            serde_json::to_string(&template)?
        ],
    )?;
    tx.commit()?;
    Ok(template)
}

fn delete(store: &BotStore, scope: MemoryScope, id: Uuid, expected_revision: u32) -> Result<()> {
    let mut db = store.connect()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    scope.validate(&tx)?;
    let current = read(&tx, scope, id)?.context("模板已删除或不属于当前会话")?;
    ensure!(
        current.revision == expected_revision,
        "模板已经更新，请刷新后再删除"
    );
    tx.execute(
        "DELETE FROM bot_task_templates WHERE scope=?1 AND id=?2",
        params![scope.key(), id.to_string()],
    )?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn list_bot_task_templates(
    scope: MemoryScope,
    store: State<'_, BotStore>,
) -> Result<Vec<TaskTemplate>, String> {
    let path = store.path.clone();
    crate::blocking_command(move || list(&BotStore::new(path), scope).map_err(crate::to_err)).await
}

#[tauri::command]
pub(crate) async fn save_bot_task_template(
    scope: MemoryScope,
    input: TemplateInput,
    store: State<'_, BotStore>,
) -> Result<TaskTemplate, String> {
    let path = store.path.clone();
    crate::blocking_command(move || save(&BotStore::new(path), scope, input).map_err(crate::to_err))
        .await
}

#[tauri::command]
pub(crate) async fn delete_bot_task_template(
    scope: MemoryScope,
    id: Uuid,
    expected_revision: u32,
    store: State<'_, BotStore>,
) -> Result<(), String> {
    let path = store.path.clone();
    crate::blocking_command(move || {
        delete(&BotStore::new(path), scope, id, expected_revision).map_err(crate::to_err)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(store: &BotStore, root: &Path) -> MemoryScope {
        let mut p = templates().remove(0);
        p.directory = Some(root.to_owned());
        p.name = Uuid::new_v4().to_string();
        MemoryScope::Bot {
            id: store.save_profile(p).unwrap().id.unwrap(),
        }
    }

    fn draft(
        id: Uuid,
        source_message_id: Option<Uuid>,
        expected_revision: Option<u32>,
        prompt: &str,
    ) -> TemplateInput {
        TemplateInput {
            id,
            title: "  发布任务  ".into(),
            prompt: prompt.into(),
            source_message_id,
            expected_revision,
        }
    }

    #[test]
    fn saved_prompt_is_scoped_inert_and_does_not_copy_attachments() {
        let root = tempfile::tempdir().unwrap();
        let db = root.path().join("bots.db");
        let store = BotStore::new(db.clone());
        let a = profile(&store, root.path());
        let b = profile(&store, root.path());
        let msg = Uuid::new_v4();
        store
            .send(BotMessageInput {
                id: msg,
                scope: a,
                text: "请检查 Windows".into(),
                attachments: vec![root
                    .path()
                    .join("secret.pdf")
                    .to_string_lossy()
                    .into_owned()],
                recipients: vec![],
                reply_to: None,
                skill: None,
                parallel: false,
                report_back: false,
            })
            .unwrap();
        let id = Uuid::new_v4();
        let input = || draft(id, Some(msg), None, "检查 {{平台}}");
        assert!(save(&store, b, input()).is_err());
        let saved = save(&store, a, input()).unwrap();
        assert_eq!(saved.title, "发布任务");
        assert_eq!(save(&store, a, input()).unwrap().revision, 1);
        let records = list(&BotStore::new(db), a).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].source_message_id, Some(msg));
        assert!(!serde_json::to_string(&records)
            .unwrap()
            .contains("secret.pdf"));
        assert!(list(&store, b).unwrap().is_empty());
        assert!(delete(&store, b, id, 1).is_err());
        let connection = store.connect().unwrap();
        let messages = BotStore::messages(&connection, a).unwrap();
        assert_eq!(messages.len(), 1);
        assert!(messages[0].runs.iter().all(|run| !run.dispatched));
    }

    #[test]
    fn stale_template_changes_do_not_overwrite_or_recreate_data() {
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let scope = profile(&store, root.path());
        let id = Uuid::new_v4();
        let write = |version, prompt: &str| save(&store, scope, draft(id, None, version, prompt));
        for prompt in [" ", "a\0b", &"字".repeat(12_001)] {
            assert!(write(None, prompt).is_err());
        }
        assert_eq!(write(None, "一").unwrap().revision, 1);
        assert_eq!(write(Some(1), "二").unwrap().revision, 2);
        assert!(write(Some(1), "三").is_err());
        assert!(delete(&store, scope, id, 1).is_err());
        assert_eq!(list(&store, scope).unwrap()[0].prompt, "二");
        delete(&store, scope, id, 2).unwrap();
        assert!(write(Some(2), "重建").is_err());
        assert!(list(&store, scope).unwrap().is_empty());
    }
}
