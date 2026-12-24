use super::*;
use crate::{
    routes::{Route, MAGPIE},
    workbuddy::MODELS,
};
use std::{fs, path::Path};
fn member(n: usize) -> Member {
    Member {
        route: Route {
            id: format!("magpie-{n}"),
            via_magpie: true,
            engine: "direct".into(),
            base: MAGPIE.into(),
            model: MODELS[n].into(),
            auth: "none".into(),
        },
        label: ["DeepSeek", "GLM"][n].into(),
        skill: ["核心实现、算法", "工具实现、独立审查"][n].into(),
        group: String::new(),
        access: Access::Full,
        priority: 3,
    }
}
fn stage(kind: Kind, title: &str) -> Stage {
    Stage {
        kind,
        title: title.into(),
        instruction: String::new(),
        access: match kind {
            Kind::Build | Kind::Slides => Access::Write,
            Kind::Test => Access::Full,
            _ => Access::Read,
        },
        pinned: 0,
        parallel: kind == Kind::Build,
    }
}
fn spec(dir: &Path) -> Spec {
    Spec {
        root: dir.display().to_string(),
        title: "程序开发".into(),
        goal: "修复两个独立函数".into(),
        main: 1,
        parallel: 2,
        account_limit: 2,
        order_mode: OrderMode::Specialty,
        permission: Access::Full,
        members: vec![member(0), member(1)],
        stages: vec![
            stage(Kind::Build, "实现"),
            stage(Kind::Test, "测试"),
            stage(Kind::Review, "审查"),
            stage(Kind::Summary, "验收"),
        ],
        rules: vec![],
        test: "node".into(),
        repair: true,
    }
}
fn task(stage: usize, model: usize, writes: &[&str]) -> Task {
    Task {
        stage,
        model,
        title: "开发".into(),
        goal: "按文件说明实施".into(),
        why: "代码能力".into(),
        accept: "测试通过".into(),
        reads: vec![],
        writes: writes.iter().map(|s| s.to_string()).collect(),
        after: vec![],
    }
}
fn setup() -> (tempfile::TempDir, Spec, Workspace) {
    let d = tempfile::tempdir().unwrap();
    fs::write(d.path().join("a.txt"), "alpha\r\nbeta\r\n").unwrap();
    let mut s = spec(d.path());
    s.stages.truncate(1);
    let dir = workspace::root(&s.root).unwrap();
    let index = workspace::scan(&dir, &[]).unwrap();
    (d, s, Workspace::new(dir, index))
}
fn art(path: &str, s: &str) -> workspace::Artifact {
    workspace::Artifact {
        path: path.into(),
        bytes: s.as_bytes().to_vec(),
        description: None,
        author: 1,
    }
}
#[test]
fn normalized_paths_and_closed_modules() {
    let (_d, mut s, w) = setup();
    for path in [
        "../x",
        "a/../../oops",
        "c:\\code",
        ".git/config",
        "API.env",
        "d/x:ads",
        "logs/./test",
        "a//b",
        "src/COM1.rs",
        "NUL",
        "con .rs",
        "secret.pem",
        "a/b ",
        "dir~1/test",
        "~/a",
        "\\\\x\\y",
        "sub/credentials.json",
        ".env.production",
        "node_modules/net.js",
        "aux.",
    ] {
        assert!(workspace::relative(path).is_err(), "accepted {path}")
    }
    s.rules = vec![
        Rule {
            path: "src".into(),
            access: Access::Read,
        },
        Rule {
            path: "src/generated".into(),
            access: Access::Full,
        },
    ];
    for path in ["SRC/a.ts", "src\\generated/x.ts"] {
        assert!(plan::validate(&s, &w, &mut [task(1, 1, &[path])]).is_err())
    }
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["src-other/a.ts"])]).is_ok());
    s.members[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["src-other/x"])]).is_err());
    s.members[0].access = Access::Full;
    s.stages[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &["a.txt"])]).is_err());
}
#[test]
fn locks_exclude_nested_projects_not_siblings() {
    let (d, s, _) = setup();
    let inner = d.path().join("nested");
    fs::create_dir(&inner).unwrap();
    let first = Run::new(s.clone()).unwrap();
    assert!(Run::new(s).is_err());
    assert!(Run::new(spec(&inner)).is_err());
    let another = tempfile::tempdir().unwrap();
    let _other = Run::new(spec(another.path())).unwrap();
    first.finish("cancelled", "已取消");
    assert!(Run::new(spec(&inner)).is_ok());
}
#[test]
fn scopes_and_state_do_not_trust_model_claims() {
    let (d, mut s, mut w) = setup();
    fs::write(d.path().join(".env"), "private").unwrap();
    fs::create_dir(d.path().join("internal")).unwrap();
    fs::write(d.path().join("internal/settings.json"), "{}").unwrap();
    s.rules = vec![Rule {
        path: "internal".into(),
        access: Access::Deny,
    }];
    let idx = workspace::scan(&w.root, &s.rules).unwrap();
    assert_eq!(idx.files.len(), 1);
    for mut tasks in [
        vec![task(1, 3, &[])],
        vec![task(2, 1, &[])],
        vec![task(1, 1, &["internal/a"])],
        vec![task(1, 1, &["src", "src/x"])],
        vec![task(1, 1, &["a.txt", "A.TXT"])],
    ] {
        assert!(plan::validate(&s, &w, &mut tasks).is_err())
    }
    let mut t = task(1, 1, &["a.txt"]);
    t.after.push(1);
    assert!(plan::validate(&s, &w, &mut [t.clone()]).is_err());
    t.after.clear();
    w.freeze(&[t.clone()]).unwrap();
    assert!(w.stage(&s, &t, vec![art("other", "x")]).is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","files":[{"path":"no","content":"oops"}]}"#
    )
    .is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","read":{"path":"other","offset":0}}"#
    )
    .is_err());
    assert!(worker::decode(&s, &t, &w, r#"{"summary":"ok","shell":"not accepted"}"#).is_err());
    assert!(worker::decode(
        &s,
        &t,
        &w,
        r#"{"summary":"ok","edits":[{"path":"a.txt","find":"a","replace":"oops"}]}"#
    )
    .is_err());
    let reply =
        r#"{"summary":"done","edits":[{"path":"a.txt","find":"alpha","replace":"updated"}]}"#;
    let worker::Outcome::Done(result) = worker::decode(&s, &t, &w, reply).unwrap() else {
        panic!()
    };
    w.stage(&s, &t, result.artifacts).unwrap();
    assert_eq!(w.text("a.txt"), Some("updated\r\nbeta\r\n"));
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "alpha\r\nbeta\r\n"
    );
    s.permission = Access::Read;
    assert!(w.apply(&s, &[t]).is_err());
}
#[test]
fn locks_and_dag_for_shared_files_and_accounts() {
    let (_d, s, w) = setup();
    let mut tasks = vec![task(1, 1, &["lib/T.ts"]), task(1, 2, &["LIB/t.ts"])];
    plan::validate(&s, &w, &mut tasks).unwrap();
    assert_eq!(tasks[1].after, [1]);
    assert_eq!(tasks[1].writes[0], "lib/T.ts");
    let mut a = s.members[0].route.clone();
    let mut b = s.members[1].route.clone();
    for r in [&mut a, &mut b] {
        r.model = r.model.replace("workbuddy/", "unit-test-lock/")
    }
    let lease = limits::job(&a, 2, "tmp", &tasks[0]).unwrap();
    let other = task(1, 2, &["independent.txt"]);
    assert!(limits::job(&b, 2, "tmp", &tasks[1]).is_err());
    assert!(limits::job(&b, 1, "tmp", &other).is_err());
    assert!(limits::job(&a, 2, "tmp", &other).is_err());
    assert!(limits::job(&b, 2, "tmp", &other).is_ok());
    drop(lease);
    assert!(limits::job(&b, 1, "tmp", &tasks[1]).is_ok())
}

#[test]
fn stale_input_prevents_all_writes_and_abandon_is_clean() {
    let (d, s, mut w) = setup();
    let mut t = task(1, 1, &["src/b.txt"]);
    t.reads = vec!["a.txt".into()];
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("src/b.txt", "file")]).unwrap();
    fs::write(d.path().join("a.txt"), "edited outside").unwrap();
    assert!(w.apply(&s, &[t]).is_err());
    assert!(!d.path().join("src/b.txt").exists());
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "edited outside"
    );
}
#[test]
fn overlay_then_explicit_apply() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["a.txt", "book/one.md"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(
        &s,
        &t,
        vec![art("a.txt", "next"), art("book/one.md", "chapter")],
    )
    .unwrap();
    assert_eq!(w.list().len(), 2);
    assert_eq!(w.diff("a.txt").unwrap().before, "alpha\r\nbeta\r\n");
    assert!(!d.path().join("book").exists());
    w.apply(&s, &[t.clone()]).unwrap();
    assert_eq!(
        fs::read_to_string(d.path().join("book/one.md")).unwrap(),
        "chapter"
    );
    assert!(w.apply(&s, &[t]).is_err())
}
#[test]
fn blocks_links_and_key_material() {
    let (d, _, w) = setup();
    let dest = tempfile::tempdir().unwrap();
    let junction = d.path().join("overlap");
    #[cfg(windows)]
    junction::create(dest.path(), &junction).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(dest.path(), &junction).unwrap();
    assert!(workspace::check_path(&w.root, "overlap/secret.txt").is_err());
    assert!(workspace::root(&junction.to_string_lossy()).is_err());
    fs::hard_link(d.path().join("a.txt"), d.path().join("alias.txt")).unwrap();
    assert!(workspace::original(&w.root, "alias.txt").is_err());
    assert!(workspace::sensitive(&format!(
        "api_key = '{}'",
        "a".repeat(18)
    )));
    assert!(!workspace::redact(&format!("api_key = '{}'", "a".repeat(18)), 120).contains("aaaa"));
}
#[test]
fn editable_slide_package_with_safe_text() {
    let pages = (0..4)
        .map(|n| slides::Slide {
            title: format!("第 {n} 页"),
            points: vec!["A & B <分享>".into()],
        })
        .collect::<Vec<_>>();
    assert!(slides::render(&pages[..1]).is_err());
    let (bytes, preview) = slides::render(&pages).unwrap();
    assert!(preview.contains("第 4 页"));
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut body = String::new();
    std::io::Read::read_to_string(
        &mut zip.by_name("ppt/slides/slide1.xml").unwrap(),
        &mut body,
    )
    .unwrap();
    assert!(body.contains("A &amp; B &lt;分享&gt;"));
}
#[test]
fn test_copy_executes_candidate_code_not_original() {
    let (d, s, mut w) = setup();
    let t = task(1, 1, &["sum.test.mjs"]);
    w.freeze(&[t.clone()]).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    for (expected, expr) in [(true, "1+1"), (false, "1+2")] {
        w.stage(&s,&t,vec![art("sum.test.mjs",&format!("import test from 'node:test';import assert from 'node:assert/strict';test('math',()=>assert.equal({expr},2))"))]).unwrap();
        let m = checks::material(&s, &w, &stop).unwrap();
        let res = checks::run("node", 1, 1, m, stop.clone());
        assert_eq!(res.ok, expected, "{}", res.text);
        assert!(!d.path().join("sum.test.mjs").exists());
    }
}

// This opt-in test sends only generated arithmetic examples through the explicitly
// selected WorkBuddy routes. It never sends the repository or uses its test scripts.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "uses two local Magpie models and quota"]
async fn magpie_live_project() {
    let d = tempfile::tempdir().unwrap();
    fs::write(
        d.path().join("north.md"),
        "北区的固定分数为 17。文件 north.txt 里只放这个阿拉伯数字。",
    )
    .unwrap();
    fs::write(
        d.path().join("south.md"),
        "南区的固定分数为 25。文件 south.txt 里只放这个阿拉伯数字。",
    )
    .unwrap();
    fs::write(d.path().join("scores.test.mjs"),"import {readFileSync} from 'node:fs';import test from 'node:test';import assert from 'node:assert/strict';test('total',()=>assert.equal(Number(readFileSync('north.txt','utf8'))+Number(readFileSync('south.txt','utf8')),42));").unwrap();
    let mut cfg = spec(d.path());
    cfg.goal="第一阶段将两个互相独立的抄录任务并行分给不同模型。只读 north.md 按说明生成 north.txt，只读 south.md 按说明生成 south.txt。两份内容之间没有依赖，不修改原文或测试。第二阶段用已有 scores.test.mjs 核对分数和为 42，其后审查并汇总。".into();
    let run = Run::new(cfg).unwrap();
    dispatch::generate(run.clone()).await.unwrap();
    let view = run.snapshot();
    for c in &view.cells {
        println!(
            "stage={} model={} {:?} reads={:?} writes={:?} after={:?}",
            c.task.stage, c.task.model, c.task.title, c.task.reads, c.task.writes, c.task.after
        )
    }
    let first = view
        .cells
        .iter()
        .filter(|c| c.task.stage == 1)
        .collect::<Vec<_>>();
    assert_eq!(first.len(), 2);
    assert_ne!(first[0].task.model, first[1].task.model);
    assert!(view
        .cells
        .iter()
        .flat_map(|c| c.task.writes.iter())
        .all(|p| matches!(p.as_str(), "north.txt" | "south.txt")));
    run.decide(None).unwrap();
    let r = run.clone();
    let handle = tokio::spawn(async move { dispatch::execute(r).await });
    let mut trace = String::new();
    while !handle.is_finished() {
        let snap = run.snapshot();
        let current = format!(
            "{} {} #{} calls={} peak={}",
            snap.status, snap.message, snap.stage, snap.calls, snap.peak
        );
        if trace != current {
            println!("{current}");
            trace = current;
        }
        if snap.status == "testApproval" {
            assert!(!d.path().join("north.txt").exists() && !d.path().join("south.txt").exists());
            let mut v = run.view.lock().unwrap();
            v.set(
                "working",
                "已核对仅写入两个文本文件，允许执行固定本地算术测试",
            );
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    let result = handle.await.unwrap();
    let v = run.snapshot();
    for e in &v.events {
        println!("{} {}", e.time, e.text);
    }
    for t in &v.tests {
        println!("test: {} {}", t.ok, t.text);
    }
    result.unwrap();
    assert_eq!(v.status, "preview");
    assert_eq!(v.peak, 2);
    assert!(v.tests.last().unwrap().ok);
    assert!(v.cells[0].started < v.cells[1].ended && v.cells[1].started < v.cells[0].ended);
    run.commit().unwrap();
    for (name, expected) in [("north.txt", "17"), ("south.txt", "25")] {
        assert_eq!(
            fs::read_to_string(d.path().join(name)).unwrap().trim(),
            expected
        );
    }
    println!(
        "Magpie LIVE passed · {} calls · {} ms",
        v.calls,
        now() - v.started
    );
}

#[test]
fn earlier_readers_cannot_be_overtaken_by_a_waiting_writer() {
    let (_d, s, w) = setup();
    let mut first = task(1, 1, &[]);
    first.reads = vec!["a.txt".into()];
    let mut another = first.clone();
    another.model = 2;
    let mut write = task(1, 1, &["A.txt"]);
    write.reads = vec!["a.txt".into()];
    let mut jobs = vec![first, another, write, task(1, 2, &["a.txt"])];
    for _ in 0..2 {
        plan::validate(&s, &w, &mut jobs).unwrap();
        assert!(jobs[0].after.is_empty() && jobs[1].after.is_empty());
        assert_eq!(jobs[2].after, vec![1, 2]);
        assert_eq!(jobs[3].after, vec![3]);
    }
}

#[test]
fn privacy_and_long_file_diff() {
    let (d, mut s, mut w) = setup();
    s.rules = vec![
        Rule {
            path: "excluded".into(),
            access: Access::Deny,
        },
        Rule {
            path: "excluded/sub".into(),
            access: Access::Read,
        },
    ];
    let text = plan::prompt(&s, &w);
    assert!(!text.contains("excluded"));
    assert!(!workspace::sensitive(
        "task-description-very-long-example.md"
    ));
    assert!(workspace::sensitive(
        "token: null, token: 'fake_value_to_exercise_redaction'"
    ));
    assert!(workspace::sensitive("sk-a sk-01234567891234567890"));
    let prefix = "一行文字\n".repeat(3600);
    fs::write(d.path().join("a.txt"), format!("{prefix}old_end\n")).unwrap();
    let t = task(1, 1, &["a.txt"]);
    w.freeze(&[t.clone()]).unwrap();
    w.stage(&s, &t, vec![art("a.txt", &format!("{prefix}new_end\n"))])
        .unwrap();
    s.stages.push(stage(Kind::Review, "验收"));
    let mut reviewer = task(2, 2, &[]);
    reviewer.reads = vec!["a.txt".into()];
    let context = worker::context(&s, &reviewer, &w, &View::default(), "").unwrap();
    assert!(context.contains("old_end") && context.contains("new_end"));
    assert!(context.chars().count() < 20000);
    assert!(worker::decode(
        &s,
        &reviewer,
        &w,
        r#"{"summary":"pass","approved":true,"files":[{"path":"a.txt","content":"overwrite"}]}"#
    )
    .is_err());
}

#[test]
fn review_and_test_roles_are_scoped() {
    let (_d, mut s, w) = setup();
    s.stages = vec![stage(Kind::Test, "测试")];
    s.members[0].access = Access::Read;
    assert!(plan::validate(&s, &w, &mut [task(1, 1, &[])]).is_err());
    assert!(plan::validate(&s, &w, &mut [task(1, 2, &[])]).is_ok());
    s.stages[0].pinned = 1;
    assert!(s.validate().is_err());
    s.test = "static".into();
    assert!(s.validate().is_ok());
    s.stages = vec![stage(Kind::Slides, "导出")];
    s.stages[0].pinned = 1;
    assert!(s.validate().is_err());
    s.stages[0].pinned = 2;
    assert!(s.validate().is_ok());
}

#[test]
fn failed_static_and_empty_test_commands_are_not_successes() {
    let (_d, mut s, mut w) = setup();
    let stop = Arc::new(AtomicBool::new(false));
    let t = task(1, 1, &["bad.json"]);
    w.freeze(&[t.clone()]).unwrap();
    for (case, source) in [
        ("static", "{"),
        ("static", "<<<<<<< HEAD\n{}"),
        ("node", "{}"),
    ] {
        s.test = case.into();
        w.stage(&s, &t, vec![art("bad.json", source)]).unwrap();
        let data = checks::material(&s, &w, &stop).unwrap();
        let result = checks::run(&s.test, 1, 1, data, stop.clone());
        assert!(!result.ok, "{case}: {}", result.text);
    }
}

#[test]
#[ignore = "requires Python, npm and a working Rust toolchain on PATH"]
fn local_test_runners() {
    let stop = Arc::new(AtomicBool::new(false));
    for (tool, files) in [
      ("python",vec![("test_calc.py","import unittest\nclass Local(unittest.TestCase):\n    def test_sum(self): self.assertEqual(40+2,42)\n")]),
      ("npm",vec![("package.json",r#"{"name":"sample","scripts":{"pretest":"node invalid.js","test":"node verify.js"}}"#),("verify.js","if (40+2 !== 42) process.exit(1); console.log('smoke ok');")]),
      ("cargo",vec![("Cargo.toml","[package]\nname='test_sample'\nversion='0.1.0'\nedition='2021'\n"),("src/lib.rs","#[test] fn add(){assert_eq!(40+2,42);}")])
    ] {
       let (d,mut s,mut w)=setup();
       s.test=tool.into();
       let t=task(1,1,&files.iter().map(|x|x.0).collect::<Vec<_>>());
       w.freeze(&[t.clone()]).unwrap();
       w.stage(&s,&t,files.iter().map(|(p,body)|art(p,body)).collect()).unwrap();
       let m=checks::material(&s,&w,&stop).unwrap();
       let result=checks::run(tool,1,1,m,stop.clone());
       println!("{} => {}",tool,result.text);
       assert!(result.ok,"{}: {}",tool,result.text);
       assert!(!d.path().join(files[0].0).exists());
    }
}

#[test]
fn dispatch_uses_order_not_task_index_and_groups_only_matching_jobs() {
    let (_dir, mut spec, _) = setup();
    let jobs: Vec<Cell> = vec![
        task(1, 2, &[]).into(),
        task(1, 1, &[]).into(),
        task(2, 1, &[]).into(),
    ];
    let queue = |spec: &Spec| {
        order::queue(spec, &jobs, 1)
            .into_iter()
            .map(|d| (d.index, d.wait))
            .collect::<Vec<_>>()
    };
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[0].skill = "实现、 API 、实现".into();
    spec.members[1].skill = "api,实现".into();
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    spec.members[0].group = "Team A ".into();
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[1].skill = "审稿".into();
    spec.members[1].group = "team a".into();
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    spec.order_mode = OrderMode::Parallel;
    assert_eq!(queue(&spec), [(1, None), (0, None)]);
    spec.members[1].group.clear();
    spec.order_mode = OrderMode::Serial;
    assert_eq!(queue(&spec), [(1, None), (0, Some(1))]);
    assert_eq!(jobs[0].task.model, 2);
    assert!(jobs[0].task.after.is_empty());
    assert_eq!(order::queue(&spec, &jobs, 2)[0].wait, None);
}

#[test]
fn ordered_execution_respects_reverse_file_dependencies() {
    let (_dir, mut spec, w) = setup();
    spec.stages.truncate(1);
    spec.order_mode = OrderMode::Serial;
    let mut tasks = vec![
        task(1, 2, &["base.ts"]),
        task(1, 1, &["other.ts"]),
        task(1, 2, &["last.ts"]),
    ];
    tasks[1].reads.push("Base.ts".into());
    plan::validate(&spec, &w, &mut tasks).unwrap();
    assert_eq!(tasks[1].after, [1]);
    let cells = tasks.into_iter().map(Cell::from).collect::<Vec<_>>();
    let sequence = order::queue(&spec, &cells, 1)
        .into_iter()
        .map(|d| (d.index, d.wait))
        .collect::<Vec<_>>();
    assert_eq!(sequence, [(1, Some(0)), (0, None), (2, Some(1))]);
    assert!(cells[2].task.after.is_empty());
}

#[test]
fn order_modes_are_backwards_compatible_and_groups_are_local() {
    let (_dir, mut spec, w) = setup();
    assert_eq!(OrderMode::default(), OrderMode::Specialty);
    for m in &mut spec.members {
        m.group = "PRIVATE-GROUP".to_string();
    }
    let msg = plan::prompt(&spec, &w);
    assert!(!msg.contains("PRIVATE-GROUP"));
    assert!(msg.contains("\"orderGroup\":1"));
    assert!(msg.contains("\"orderMode\":\"specialty\""));
    spec.members[0].group = "a".repeat(33);
    assert!(spec.validate().is_err());
}
