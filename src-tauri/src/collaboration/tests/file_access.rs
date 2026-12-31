use super::*;

const SECRET: &str = "SYNTHETIC_VALUE_1029384";

#[test]
fn regexp_scanner_is_executable_in_the_copy_but_credentials_remain_protected() {
    let (dir, mut spec, mut w) = setup();
    let source = "export function count(text: string) {\n  const strings = /abc/g;\n  let token: RegExpExecArray | null;\n  let total = 0;\n  while ((token = strings.exec(text))) {\n    total += token[0].length;\n  }\n  return total;\n}\n";
    let test = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {count} from './sample.ts';\ntest('regex scanner',()=>assert.equal(count('abc abc'), 6));\n";
    fs::write(dir.path().join("sample.ts"), source).unwrap();
    fs::write(dir.path().join("scan.test.mjs"), test).unwrap();
    spec.stages[0].access = Access::Full;
    let mut t = task(1, 1, &["sample.ts"]);
    t.reads = vec!["sample.ts".into(), "scan.test.mjs".into()];
    w.index = workspace::scan(&w.root, &[]).unwrap();
    let mut tasks = [t];
    plan::validate(&spec, &w, &mut tasks).unwrap();
    w.freeze_approved(&spec, &tasks, 1, &[]).unwrap();
    assert_eq!(w.text("sample.ts"), Some(source));
    assert!(!w.masked("sample.ts"));
    assert_eq!(fs::read_to_string(dir.path().join("sample.ts")).unwrap(), source);
    let stop = Arc::new(AtomicBool::new(false));
    let copy = checks::material(&spec, &w, &stop).unwrap();
    let proof = checks::run("node", 1, 1, copy, stop);
    assert!(proof.ok && !proof.skipped, "{}", proof.text);
    for line in [
        "token: SYNTHETIC_VALUE_1029384",
        "token = 'SYNTHETIC_VALUE_1029384';",
        "let token: RegExpExecArray | null; const token = 'SYNTHETIC_VALUE_1029384';",
        "while ((token = strings.exec(text))) { // api_key: SYNTHETIC_VALUE_1029384",
        "while ((token = SYNTHETIC_VALUE_1029384)) {",
        "const note = 'let token: RegExpExecArray | null;';",
    ] {
        assert!(workspace::sensitive(line));
    }
}
const EXAMPLE: &str =
    "const sample = \"mode: demo\\napi_key: SYNTHETIC_VALUE_1029384\\n\";\r\nconst n = 1;\r\n";

fn requests(err: ActionError) -> Vec<serde_json::Value> {
    let value = serde_json::to_value(err).unwrap();
    assert!(!value.to_string().contains(SECRET));
    value["fileAccess"].as_array().unwrap().clone()
}

fn grants(request: &serde_json::Value) -> Vec<String> {
    request["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["grant"].as_str().unwrap().to_owned())
        .collect()
}

fn fixture() -> (tempfile::TempDir, Spec, Workspace) {
    let (d, mut spec, w) = setup();
    fs::write(d.path().join("a.txt"), EXAMPLE).unwrap();
    spec.stages[0].access = Access::Full;
    (d, spec, w)
}

#[test]
fn full_approval_protects_prompts_diffs_preview_rollback_and_final_write() {
    let (d, spec, mut w) = fixture();
    let path = d.path().join("a.txt");
    let mut tasks = [task(1, 1, &["a.txt"])];
    plan::validate(&spec, &w, &mut tasks).unwrap();
    w.freeze_approved(&spec, &tasks, 1, &[]).unwrap();
    let t = &tasks[0];
    let masked = w.text("a.txt").unwrap().to_owned();
    assert!(masked.contains("api_key: AC_MASK@") && masked.contains("\\n\";\r\nconst n = 1;"));
    assert!(!masked.contains(SECRET));
    let prompt = worker::context(&spec, t, &w, &View::default(), "").unwrap();
    assert!(!prompt.text.contains(SECRET) && prompt.text.contains(&masked));
    assert!(workspace::original(&w.root, "a.txt").is_err());
    for invalid in [
        "no protected line".to_owned(),
        masked.replace("api_key", "other"),
        masked.repeat(2),
        masked.replace("n = 1", "n = 2; password = ANOTHER_DUMMY_VALUE"),
    ] {
        assert!(w.stage(&spec, t, vec![art("a.txt", &invalid)]).is_err());
        assert!(w.changes.is_empty());
    }
    let reply = r#"{"summary":"更新常量","edits":[{"path":"a.txt","find":"const n = 1;","replace":"const n = 2;"}]}"#;
    let worker::Outcome::Done(result) = worker::decode(&spec, t, &w, reply).unwrap() else {
        panic!()
    };
    w.stage(&spec, t, result.artifacts).unwrap();
    let diff = w.diff("a.txt").unwrap();
    assert_eq!(diff.before, masked);
    assert_eq!(diff.after, masked.replace("n = 1", "n = 2"));
    assert_eq!(fs::read_to_string(&path).unwrap(), EXAMPLE);
    w.preview_apply(&spec, &tasks).unwrap();
    let expected = EXAMPLE.replace("n = 1", "n = 2");
    assert_eq!(fs::read_to_string(&path).unwrap(), expected);
    assert!(w.preflight(&tasks).iter().all(|i| i.status == "passed"));
    w.rollback_preview().unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), EXAMPLE);
    w.apply(&spec, &tasks).unwrap();
    assert_eq!(fs::read_to_string(path).unwrap(), expected);
    assert!(!w.text("a.txt").unwrap().contains(SECRET));
}

#[test]
fn protected_field_only_conflict_blocks_write_and_rollback() {
    let (d, spec, mut w) = fixture();
    let path = d.path().join("a.txt");
    let tasks = [task(1, 1, &["a.txt"])];
    w.freeze_approved(&spec, &tasks, 1, &[]).unwrap();
    let candidate = w.text("a.txt").unwrap().replace("n = 1", "n = 2");
    w.stage(&spec, &tasks[0], vec![art("a.txt", &candidate)])
        .unwrap();
    let external = EXAMPLE.replace(SECRET, "OTHER_SYNTHETIC_VALUE");
    fs::write(&path, &external).unwrap();
    assert_eq!(w.preflight(&tasks)[0].status, "failed");
    assert!(w.apply(&spec, &tasks).is_err());
    assert!(w.preview_apply(&spec, &tasks).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), external);
    fs::write(&path, EXAMPLE).unwrap();
    w.preview_apply(&spec, &tasks).unwrap();
    let external = external.replace("n = 1", "n = 2");
    fs::write(&path, &external).unwrap();
    assert!(w.rollback_preview().is_err());
    assert!(w.apply(&spec, &tasks).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), external);
}

#[test]
fn mixed_access_filters_full_and_disabled_collects_all_paths_and_rechecks_receipts() {
    let (d, spec, mut w) = fixture();
    fs::write(d.path().join("b.txt"), format!("password: {SECRET}\n")).unwrap();
    w.index = workspace::scan(&w.root, &[]).unwrap();
    let mut tasks = vec![
        task(1, 1, &[]),
        task(1, 2, &["A.txt"]),
        task(1, 1, &[]),
        task(1, 2, &[]),
    ];
    for t in &mut tasks {
        t.reads = vec!["A.txt".into(), "b.txt".into()];
    }
    tasks[1].access = Some(Access::Write);
    tasks[2].access = Some(Access::Read);
    tasks[3].access = Some(Access::Read);
    tasks[3].enabled = false;
    plan::validate(&spec, &w, &mut tasks).unwrap();
    let first = requests(w.freeze_approved(&spec, &tasks, 1, &[]).unwrap_err());
    assert_eq!(first.len(), 2);
    for file in &first {
        assert_eq!(file["items"].as_array().unwrap().len(), 2);
        assert_eq!(file["items"][0]["task"], 2);
        assert_eq!(file["items"][1]["task"], 3);
    }
    let ids: Vec<_> = first.iter().flat_map(grants).collect();
    assert_eq!(
        ids.iter().collect::<std::collections::HashSet<_>>().len(),
        4
    );
    assert!(w.freeze_approved(&spec, &tasks, 1, &ids[..3]).is_err());
    assert!(w.freeze_approved(&spec, &tasks, 2, &ids).is_err());
    let mut other = Workspace::new(w.root.clone(), workspace::scan(&w.root, &[]).unwrap());
    assert!(other.freeze_approved(&spec, &tasks, 1, &ids).is_err());
    let mut edited = tasks.clone();
    edited[2].model = 2;
    assert!(w.freeze_approved(&spec, &edited, 1, &ids).is_err());
    edited[2] = tasks[2].clone();
    edited[2].writes.push("a.txt".into());
    assert!(w.freeze_approved(&spec, &edited, 1, &ids).is_err());
    fs::write(
        d.path().join("a.txt"),
        EXAMPLE.replace(SECRET, "SYNTHETIC_VALUE_CHANGED"),
    )
    .unwrap();
    let changed = requests(w.freeze_approved(&spec, &tasks, 1, &ids).unwrap_err());
    assert_ne!(grants(&changed[0]), grants(&first[0]));
    assert_eq!(grants(&changed[1]), grants(&first[1]));
    assert!(w.base.is_empty());
    fs::write(d.path().join("a.txt"), EXAMPLE).unwrap();
    tasks[2].reads.retain(|p| p != "a.txt");
    w.freeze_approved(&spec, &tasks, 1, &ids).unwrap();
    assert!(!w.may_read(&spec, &tasks[2], "a.txt"));
    assert!(w.may_read(&spec, &tasks[2], "b.txt"));
    assert!(w.stage(&spec, &tasks[2], vec![art("b.txt", "x")]).is_err());
    assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(), EXAMPLE);
}

#[test]
fn all_access_caps_and_hard_blocks_still_apply() {
    let (d, spec, mut w) = fixture();
    let mut reader = task(1, 1, &[]);
    reader.reads = vec!["a.txt".into()];
    let tasks = [reader];
    for cap in 0..4 {
        let mut reduced = spec.clone();
        match cap {
            0 => reduced.permission = Access::Write,
            1 => reduced.stages[0].access = Access::Read,
            2 => reduced.members[0].access = Access::Read,
            _ => reduced.rules.push(Rule {
                path: "a.txt".into(),
                access: Access::Read,
            }),
        }
        let files = requests(w.freeze_approved(&reduced, &tasks, 1, &[]).unwrap_err());
        assert_eq!(grants(&files[0]).len(), 1);
    }
    for bytes in [
        b"password: SYNTHETIC_VALUE_1029384\n-----BEGIN PRIVATE KEY-----\n".as_slice(),
        b"abc\nbinary\0",
        b"abc\n\xff",
    ] {
        fs::write(d.path().join("a.txt"), bytes).unwrap();
        let files = requests(
            w.freeze_approved(&spec, &tasks, 1, &["bogus".into()])
                .unwrap_err(),
        );
        assert_eq!(files[0]["line"], 2);
        assert!(files[0]["items"][0].get("grant").is_none());
        assert!(w.base.is_empty());
    }
}

#[tokio::test]
async fn restart_needs_fresh_consent_before_dispatch_and_does_not_reuse_prior_task_history() {
    let (d, mut spec, _) = fixture();
    spec.stages[0].access = Access::Write;
    let mut item = task(1, 1, &["new.txt"]);
    item.reads.push("a.txt".into());
    let run = Run::restore_plan(spec.clone(), vec![item]).unwrap();
    let old_version = run.snapshot().version;
    let first = requests(run.decide(None).unwrap_err());
    let old_receipts = grants(&first[0]);
    run.approve_with_reads(None, None, old_version, "approve", &old_receipts)
        .unwrap();
    let mut previous = run.snapshot();
    previous.cells[0].output = "保留原记录".into();
    let task = previous.cells[0].task.clone();
    drop(run);

    let restored = flow_resume(spec, vec![task], previous.clone())
        .await
        .unwrap();
    assert_eq!(restored.status, "plan");
    assert_eq!(restored.source_run_id, previous.id);
    assert_eq!(restored.calls, 0);
    assert_eq!(restored.cells[0].responses[0].text, "保留原记录");
    assert!(!restored.cells[0].responses[0].accepted);
    let resumed = find(&restored.id).unwrap();
    let files = requests(
        resumed
            .approve_with_reads(None, None, restored.version, "approve", &old_receipts)
            .unwrap_err(),
    );
    assert_ne!(grants(&files[0]), old_receipts);
    assert_eq!(resumed.snapshot().status, "plan");
    assert!(resumed.work.lock().unwrap().base.is_empty());
    assert_eq!(fs::read_to_string(d.path().join("a.txt")).unwrap(), EXAMPLE);
    assert!(!d.path().join("new.txt").exists());
    flow_action(
        restored.id,
        restored.version,
        "cancel".into(),
        None,
        None,
        None,
    )
    .await
    .unwrap();
}

#[test]
fn json_preserves_other_fields_and_no_marker_can_move_to_another_file() {
    let (d, spec, mut w) = fixture();
    let original = format!(
        r#"{{"说明":"保留","api_key":"{SECRET}","enabled":true,"password":"OTHER_DUMMY_PASSWORD","mode":7}}"#
    );
    fs::write(d.path().join("a.txt"), &original).unwrap();
    let t = task(1, 1, &["a.txt", "other.txt"]);
    w.freeze_approved(&spec, std::slice::from_ref(&t), 1, &[])
        .unwrap();
    let masked = w.text("a.txt").unwrap().to_owned();
    let json: serde_json::Value = serde_json::from_str(&masked).unwrap();
    assert_eq!(json["说明"], "保留");
    assert_eq!(json["mode"], 7);
    assert_eq!(json["enabled"], true);
    for key in ["password", "api_key"] {
        assert!(json[key].as_str().unwrap().starts_with("AC_MASK@"));
    }
    assert!(!masked.contains("DUMMY") && !masked.contains(SECRET));
    assert!(w.stage(&spec, &t, vec![art("other.txt", &masked)]).is_err());
    assert!(w.changes.is_empty());
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        original
    );
}

#[test]
fn removing_a_review_reference_does_not_return_protected_text_via_the_diff() {
    let (_d, mut spec, mut w) = fixture();
    spec.stages.push(stage(Kind::Review, "独立审查"));
    let mut tasks = [task(1, 1, &["a.txt"]), task(2, 2, &[])];
    plan::validate(&spec, &w, &mut tasks).unwrap();
    w.freeze_approved(&spec, &tasks, 1, &[]).unwrap();
    let candidate = w.text("a.txt").unwrap().replace("n = 1", "n = 2");
    w.stage(&spec, &tasks[0], vec![art("a.txt", &candidate)])
        .unwrap();
    let prompt = |s: &Spec| {
        worker::context(s, &tasks[1], &w, &View::default(), "")
            .unwrap()
            .text
    };
    let restricted = prompt(&spec);
    assert!(!restricted.contains("mode: demo") && !restricted.contains(SECRET));
    assert!(restricted.contains("未获读取权限"));
    spec.stages[1].access = Access::Full;
    let full = prompt(&spec);
    assert!(full.contains("mode: demo") && !full.contains(SECRET));
}

#[test]
fn unchanged_protected_inputs_are_reusable_but_changed_hidden_values_are_not() {
    let (d, s, mut w) = fixture();
    let mut t = task(1, 1, &[]);
    t.reads.push("a.txt".to_string());
    let mut tasks = [t];
    plan::validate(&s, &w, &mut tasks).unwrap();
    let mut v = View {
        cells: vec![Cell::from(tasks[0].clone())],
        ..Default::default()
    };
    let mut inspect = |w: &mut Workspace| {
        w.freeze_approved(&s, &tasks, 1, &[]).unwrap();
        evidence::begin(&s, &mut v, w);
        let stamp = evidence::ticket(&s, &v, w, 0).unwrap();
        (
            stamp.input_id,
            stamp.read_fingerprints,
            w.text("a.txt").unwrap().to_owned(),
        )
    };
    let first = inspect(&mut w);
    let root = workspace::root(&s.root).unwrap();
    let mut other = Workspace::new(root.clone(), workspace::scan(&root, &[]).unwrap());
    assert_eq!(first, inspect(&mut other));
    fs::write(
        d.path().join("a.txt"),
        EXAMPLE.replace(SECRET, "ANOTHER_SIMULATED_VALUE"),
    )
    .unwrap();
    let changed = inspect(&mut other);
    assert_ne!(first.0, changed.0);
    assert_ne!(first.1, changed.1);
    assert_eq!(first.2, changed.2);
}
