use super::*;

fn fixture() -> (tempfile::TempDir, tempfile::TempDir, Spec, String) {
    let (project, mut s, _) = setup();
    s.stages[0].access = Access::Full;
    s.test = "static".into();
    let outside = tempfile::Builder::new()
        .prefix("AgentsChat 外部资料 ")
        .tempdir()
        .unwrap();
    let path = outside.path().join("证据 文档.md");
    fs::write(&path, "EXTERNAL_SOURCE_781\r\n").unwrap();
    (
        project,
        outside,
        s,
        path.to_string_lossy().replace('\\', "/"),
    )
}

fn grant(run: &Run) -> String {
    match run.decide(None).unwrap_err() {
        ActionError::External { scope } => scope.id,
        other => panic!("missing external confirmation: {other:?}"),
    }
}

#[test]
fn each_member_uses_its_own_rights_for_discovery_and_undeclared_files() {
    let (_project, other, mut s, file) = fixture();
    s.members[0].access = Access::Write;
    s.members[1].access = Access::Full;
    let root = workspace::root(&s.root).unwrap();
    let t = task(1, 2, &[]);
    let run = Run::restore_plan(s.clone(), vec![t.clone()]).unwrap();
    let reply = serde_json::json!({"summary":"查看资料","read":{"path":file}}).to_string();
    let w = run.work.lock().unwrap();
    let prompt = plan::prompt(&s, &w);
    assert!(prompt.text.contains("主控没有 full"));
    assert!(!prompt.text.contains("证据 文档.md"));
    assert!(matches!(
        worker::decode(&s, &t, &w, &reply),
        Ok(worker::Outcome::Inspect { .. })
    ));
    let (listing, names) =
        external::inspect(&s, &t, &root, &other.path().display().to_string()).unwrap();
    assert!(listing.directory && names.contains("证据 文档.md"));
    let (read, body) = external::inspect(&s, &t, &root, &file).unwrap();
    assert!(body.contains("EXTERNAL_SOURCE_781"));
    let mut cell = Cell::from(t.clone());
    cell.external_reads.push(read);
    external::verify(&s, &w, &cell).unwrap();
    fs::write(&file, "new").unwrap();
    assert!(external::verify(&s, &w, &cell).is_err());
    let mut lead = t.clone();
    lead.model = 1;
    assert!(external::inspect(&s, &lead, &root, &file).is_err());
    assert!(worker::decode(&s, &lead, &w, &reply).is_err());
    s.permission = Access::Write;
    assert!(external::inspect(&s, &t, &root, &file).is_err());
    assert!(worker::decode(&s, &t, &w, &reply).is_err());
    s.validate().unwrap();
    assert_eq!(s.members[1].access, Access::Write);
    assert_eq!(s.members[0].access, Access::Write);
}

#[test]
fn named_external_files_are_proposed_without_reading_body_or_widening_project() {
    let (_project, other, mut s, file) = fixture();
    s.goal = format!("请根据{}目录下的资料给出建议", other.path().display());
    fs::write(other.path().join("credentials.json"), "{}").unwrap();
    let run = Run::new(s.clone()).unwrap();
    let w = run.work.lock().unwrap();
    let p = plan::prompt(&s, &w);
    assert!(
        p.text.contains("证据 文档.md"),
        "missing inventory: {}",
        p.text
    );
    assert!(!p.text.contains("EXTERNAL_SOURCE_781") && !p.text.contains("credentials.json"));
    let mut t = task(1, 2, &[]);
    t.reads = vec![file.clone()];
    plan::validate(&s, &w, std::slice::from_mut(&mut t)).unwrap();
    assert!(w.base.is_empty());
    assert!(!w.index.files.contains_key(&file.to_lowercase()));
    for lower in [Access::Read, Access::Write] {
        for plane in 0..4 {
            let mut spec = s.clone();
            let mut t = t.clone();
            match plane {
                0 => spec.permission = lower,
                1 => spec.members[1].access = lower,
                2 => spec.stages[0].access = lower,
                _ => t.access = Some(lower),
            }
            assert!(
                plan::validate(&spec, &w, std::slice::from_mut(&mut t)).is_err(),
                "cap {plane}"
            );
        }
        s.members[0].access = lower;
        assert!(!plan::prompt(&s, &w).text.contains("证据 文档.md"));
        plan::validate(&s, &w, std::slice::from_mut(&mut t)).unwrap();
    }
}

#[test]
fn approval_binds_external_input_target_and_member_and_retains_preview_rollback() {
    let (_project, other, mut s, file) = fixture();
    s.members[0].access = Access::Write;
    let new = other.path().join("drafts").join("候选.txt");
    let dest = new.to_string_lossy().replace('\\', "/");
    let mut t = task(1, 2, &[&dest]);
    t.reads.push(file.clone());
    let run = Run::restore_plan(s.clone(), vec![t]).unwrap();
    let token = grant(&run);
    assert!(run.work.lock().unwrap().base.is_empty());
    assert!(!new.exists());
    let mut changed = run.snapshot().cells[0].task.clone();
    changed.goal = "changed".into();
    assert!(matches!(
        run.decide_approved(Some(vec![changed]), Some(&token)),
        Err(ActionError::External { .. })
    ));
    let mut reassigned = run.snapshot().cells[0].task.clone();
    reassigned.model = 1;
    assert!(run
        .decide_approved(Some(vec![reassigned]), Some(&token))
        .is_err());
    run.decide_approved(None, Some(&token)).unwrap();
    let v = run.snapshot();
    let t = v.cells[0].task.clone();
    let mut w = run.work.lock().unwrap();
    assert!(worker::context(&s, &t, &w, &v, "")
        .unwrap()
        .text
        .contains("EXTERNAL_SOURCE_781"));
    let raw = serde_json::json!({"summary":"交付","files":[{"path":dest,"content":"result"}]})
        .to_string();
    let worker::Outcome::Done(product) = worker::decode(&s, &t, &w, &raw).unwrap() else {
        panic!()
    };
    let tasks = std::slice::from_ref(&t);
    w.stage(&s, &t, product.artifacts).unwrap();
    assert_eq!(w.diff(&dest).unwrap().after, "result");
    assert!(!new.exists());
    let mut lowered = s.clone();
    lowered.permission = Access::Write;
    assert!(w.apply(&lowered, tasks).is_err());
    assert!(w.preview_apply(&lowered, tasks).is_err());
    let mut cell = v.cells[0].clone();
    let (listing, _) =
        external::inspect(&s, &t, &w.root, &other.path().display().to_string()).unwrap();
    cell.external_reads.push(listing);
    w.preview_apply(&s, tasks).unwrap();
    external::verify(&s, &w, &cell).unwrap();
    fs::write(other.path().join("unrelated.md"), "new file").unwrap();
    assert!(external::verify(&s, &w, &cell).is_err());
    assert_eq!(fs::read_to_string(&new).unwrap(), "result");
    w.rollback_preview().unwrap();
    assert!(!new.exists());
    w.apply(&s, tasks).unwrap();
    assert_eq!(fs::read_to_string(&new).unwrap(), "result");
    assert_eq!(fs::read_to_string(file).unwrap(), "EXTERNAL_SOURCE_781\r\n");
}

#[test]
fn module_denials_links_credentials_and_changed_inputs_are_still_enforced() {
    let (project, other, mut s, file) = fixture();
    s.rules.push(Rule {
        path: "a.txt".into(),
        access: Access::Deny,
    });
    let mut t = task(1, 1, &[]);
    let w = Run::new(s.clone()).unwrap();
    for path in [
        project.path().join("a.txt").display().to_string(),
        format!("{}/../a.txt", other.path().display()),
        format!("{}/.env", other.path().display()),
        r"\\server\share\secrets.md".into(),
        r"\\?\C:\Windows\file".into(),
        format!("{file}:stream"),
    ] {
        t.reads = vec![path.clone()];
        assert!(
            plan::validate(&s, &w.work.lock().unwrap(), std::slice::from_mut(&mut t)).is_err(),
            "{path}"
        );
    }
    drop(w);
    let alias = other.path().join("alias.md");
    fs::hard_link(&file, &alias).unwrap();
    t.reads = vec![file.clone()];
    let run = Run::restore_plan(s.clone(), vec![t.clone()]).unwrap();
    assert!(run
        .decide_approved(None, Some(&grant(&run)))
        .unwrap_err()
        .into_message()
        .contains("硬链接"));
    drop(run);
    fs::remove_file(alias).unwrap();
    let run = Run::restore_plan(s, vec![t.clone()]).unwrap();
    run.decide_approved(None, Some(&grant(&run))).unwrap();
    fs::write(file, "changed externally").unwrap();
    assert!(run
        .work
        .lock()
        .unwrap()
        .preflight(&[t])
        .iter()
        .any(|ev| ev.status == "failed"));
}

#[test]
fn full_members_can_read_generated_external_text_but_project_scope_is_unchanged() {
    let (_project, other, s, _) = fixture();
    let root = workspace::root(&s.root).unwrap();
    let name = other.path().join("build").join("reports").join("核验.log");
    fs::create_dir_all(name.parent().unwrap()).unwrap();
    fs::write(&name, "来自构建目录的文本").unwrap();
    let given = name.to_string_lossy().to_string();
    for member in [1, 2] {
        let mut t = task(1, member, &[]);
        let (entry, body) = external::inspect(&s, &t, &root, &given).unwrap();
        assert!(!entry.directory);
        assert_eq!(body, "来自构建目录的文本");
        let (_, listing) =
            external::inspect(&s, &t, &root, &other.path().display().to_string()).unwrap();
        assert!(listing.contains("build/reports/核验.log"));
        t.access = Some(Access::Write);
        assert!(external::inspect(&s, &t, &root, &given).is_err());
    }
    assert!(workspace::relative("build/reports/核验.log").is_err());
    assert!(workspace::relative("核验.log").is_err());
    for suffix in [
        "../资料",
        "target/../文档.md",
        ".git/config",
        ".env",
        ".ssh/id_rsa",
        "secrets.txt",
        "a.txt:stream",
    ] {
        let name = format!("{}/{suffix}", other.path().display());
        assert!(
            external::normalize(&root, &name, Access::Full).is_err(),
            "{name}"
        );
    }
}

#[test]
fn declared_actions_and_dynamic_access_respect_explicit_user_limits() {
    let (_project, other, mut s, file) = fixture();
    s.goal = format!(
        "仅限项目内，不执行命令。不要打开「{}」",
        other.path().display()
    );
    let run = Run::new(s.clone()).unwrap();
    let work = run.work.lock().unwrap();
    let mut t = task(1, 1, &[]);
    t.reads = vec![file.clone()];
    assert!(plan::validate(&s, &work, std::slice::from_mut(&mut t)).is_err());
    assert!(external::inspect(&s, &t, &work.root, &file).is_err());
    assert!(external::inventory(&s, &work.root, &s.goal).is_empty());
    t.commands.push(local_command::Request {
        program: "node".into(),
        args: vec!["--version".into()],
        cwd: String::new(),
    });
    assert!(local_command::validate(&s, &t).is_err());
}

#[test]
fn reviewing_external_changes_requires_its_own_grant_and_legacy_edits_keep_a_stable_receipt() {
    let (_project, other, mut s, file) = fixture();
    let dest = other
        .path()
        .join("additional.txt")
        .to_string_lossy()
        .replace('\\', "/");
    let mut writer = task(1, 2, &[&dest]);
    writer.task_id.clear();
    writer.reads.push(file.clone());
    let mut review_task = task(2, 1, &[]);
    s.stages.push(stage(Kind::Review, "核验外部差异"));
    let run = Run::new(s.clone()).unwrap();
    assert!(plan::validate(
        &s,
        &run.work.lock().unwrap(),
        &mut [writer.clone(), review_task.clone()]
    )
    .unwrap_err()
    .contains("审查任务"));
    drop(run);
    s.stages[1].access = Access::Full;
    review_task.task_id.clear();
    let original = vec![writer, review_task];
    let mut invalid = original.clone();
    invalid[0].reads = vec!["missing-old-file.txt".into()];
    let run = Run::restore_plan(s, invalid).unwrap();
    let scope = match run.decide(Some(original.clone())).unwrap_err() {
        ActionError::External { scope } => scope,
        e => panic!("unexpected error: {e:?}"),
    };
    run.decide_approved(Some(original), Some(&scope.id))
        .unwrap();
    assert_eq!(run.snapshot().status, "working");
}

#[tokio::test]
async fn stopping_a_local_command_never_launches_the_next_one_or_replays_it() {
    let (_project, other, s, _) = fixture();
    let mut t = task(1, 2, &[]);
    for code in [
        "require('node:fs').appendFileSync('started.txt','1');setTimeout(()=>{},30000)",
        "require('node:fs').appendFileSync('late.txt','2')",
    ] {
        t.commands.push(local_command::Request {
            program: "node".into(),
            args: vec!["-e".into(), code.into()],
            cwd: other.path().display().to_string(),
        });
    }
    let run = Run::restore_plan(s, vec![t]).unwrap();
    let token = grant(&run);
    run.decide_approved(None, Some(&token)).unwrap();
    let copy = run.clone();
    let running = tokio::spawn(async move { local_command::collect(&copy, 0).await });
    let started = other.path().join("started.txt");
    for _ in 0..300 {
        if started.is_file() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    }
    run.stop.store(true, std::sync::atomic::Ordering::Release);
    assert!(
        tokio::time::timeout(std::time::Duration::from_secs(6), running)
            .await
            .unwrap()
            .unwrap()
            .is_err()
    );
    run.stop.store(false, std::sync::atomic::Ordering::Release);
    assert!(local_command::collect(&run, 0).await.is_err());
    assert_eq!(fs::read_to_string(&started).unwrap(), "1");
    assert!(!other.path().join("late.txt").exists());
}

#[tokio::test]
async fn reviewed_local_command_has_real_external_cwd_literal_args_and_at_most_one_execution() {
    let (_project, other, mut s, _) = fixture();
    s.members[0].access = Access::Read;
    let mut t = task(1, 2, &[]);
    let code = "const fs=require('node:fs');fs.appendFileSync('calls.txt','1');console.log(fs.readFileSync('证据 文档.md','utf8'),process.argv[1])";
    t.commands.push(local_command::Request {
        program: "node".into(),
        args: vec!["-e".into(), code.into(), "literal & | $()".into()],
        cwd: other.path().display().to_string(),
    });
    let count = other.path().join("calls.txt");
    for cap in [Access::Read, Access::Write] {
        let mut lower = s.clone();
        lower.members[1].access = cap;
        assert!(local_command::validate(&lower, &t).is_err());
        lower = s.clone();
        lower.permission = cap;
        assert!(local_command::validate(&lower, &t).is_err());
    }
    let run = Run::restore_plan(s.clone(), vec![t]).unwrap();
    let token = grant(&run);
    let mut edited = run.snapshot().cells[0].task.clone();
    edited.commands[0].args[2] = "other".into();
    assert!(matches!(
        run.decide_approved(Some(vec![edited]), Some(&token)),
        Err(ActionError::External { .. })
    ));
    assert!(!count.exists());
    run.decide_approved(None, Some(&token)).unwrap();
    assert!(!count.exists());
    local_command::collect(&run, 0).await.unwrap();
    local_command::collect(&run, 0).await.unwrap();
    let v = run.snapshot();
    let cell = &v.cells[0];
    let receipt = &cell.command_results[0];
    assert!(receipt.ok, "{}", receipt.output);
    assert!(
        receipt.output.contains("literal & | $()")
            && receipt.output.contains("EXTERNAL_SOURCE_781")
    );
    assert!(
        worker::context(&s, &cell.task, &run.work.lock().unwrap(), &v, "")
            .unwrap()
            .text
            .contains("EXTERNAL_SOURCE_781")
    );
    assert_eq!(fs::read_to_string(count).unwrap(), "1");
    let task = cell.task.clone();
    drop(run);
    assert!(Run::resume(s, vec![task], v).is_err());
}
