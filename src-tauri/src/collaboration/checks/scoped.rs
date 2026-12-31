//! Literal Node test entries for a run-specific acceptance check. The whole
//! authorized copy remains available for imports and integrity verification.
use super::{workspace, Counterexample, Res};
use crate::collaboration::review::planning::known_test;
use std::{collections::BTreeMap, fs, path::Path};

pub(super) fn node_files(root: &Path, cases: &[Counterexample]) -> Res<Vec<String>> {
    let root = fs::canonicalize(root).map_err(|_| "无法核对本轮反例文件的测试副本")?;
    let mut files = BTreeMap::new();
    for case in cases.iter().filter(|c| c.required) {
        let path = workspace::relative(&case.source)?;
        // Node also interprets positional arguments as globs. A shell-free
        // Command and an option terminator alone do not prevent expansion.
        if known_test(&path) != Some("node")
            || path
                .split('/')
                .any(|part| part.starts_with('-') || part.trim() != part)
            || !path
                .chars()
                .all(|ch| ch.is_alphanumeric() || matches!(ch, '/' | '_' | '.' | '-' | ' '))
        {
            return Err(format!("本轮反例文件须为明确的 Node 测试相对路径 · {path}"));
        }
        let file = workspace::check_path(&root, &path)?;
        if !file.is_file() {
            return Err(format!("测试副本中缺少本轮反例文件 · {path}"));
        }
        let real = fs::canonicalize(file).map_err(|_| "无法核对本轮反例文件")?;
        if !real.starts_with(&root) {
            return Err("本轮反例文件超出测试副本".into());
        }
        files.entry(real).or_insert(path);
    }
    // An empty list after filtering would make Node discover the whole project.
    if files.is_empty() {
        return Err("本轮没有可核对的必测反例文件，未执行 Node 测试".into());
    }
    Ok(files.into_values().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collaboration::{
        checks, review,
        tests::{spec, task},
        types::{Cell, View},
        Workspace,
    };
    use std::sync::{atomic::AtomicBool, Arc};

    #[test]
    fn accepts_only_literal_test_files_in_the_copy() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir(root.join("tests")).unwrap();
        let entry = |source: &str| Counterexample {
            required: true,
            source: source.into(),
            ..Default::default()
        };
        let good = "tests/验收 1.test.mjs";
        fs::write(root.join(good), "").unwrap();
        let cases = [entry(good), entry(r"tests\验收 1.test.mjs")];
        assert_eq!(node_files(root, &cases).unwrap(), [good]);
        assert!(node_files(root, &[]).is_err());
        let mut optional = entry(good);
        optional.required = false;
        assert!(node_files(root, &[optional]).is_err());
        for source in [
            "--inspect.test.js",
            "tests/-flag.test.cjs",
            "tests/[01].test.js",
            "tests/{a,b}.test.mjs",
            "tests/!(a).test.cjs",
            "tests/helper.js",
        ] {
            fs::write(root.join(source), "").unwrap();
            assert!(
                node_files(root, &[entry(good), entry(source)]).is_err(),
                "{source}"
            );
        }
        for source in [
            "/outside.test.js",
            r"C:\outside.test.js",
            r"\\server\share\remote.test.js",
            "../outside.test.js",
            "tests/../outside.test.js",
            "tests/*.test.js",
            "tests/missing.test.js",
            "tests/one.test.js\n--inspect",
        ] {
            assert!(
                node_files(root, &[entry(good), entry(source)]).is_err(),
                "{source}"
            );
        }
    }

    #[test]
    fn node_acceptance_scopes_nine_cases_without_masking_required_or_project_failures() {
        let temp = tempfile::tempdir().unwrap();
        let spec = spec(temp.path());
        let root = workspace::root(&spec.root).unwrap();
        fs::create_dir_all(root.join("examples/parallel-math")).unwrap();
        fs::create_dir(root.join("tests")).unwrap();
        let unrelated = "examples/parallel-math/unrelated.test.mjs";
        fs::write(
            root.join(unrelated),
            "import test from 'node:test'; test('outside-suite', () => { throw Error('UNRELATED_FAILURE'); });",
        )
        .unwrap();
        let mut tasks = vec![];
        for file in 0..3 {
            let path = format!("tests/acceptance-{file}.test.mjs");
            let mut t = task(1, 2, &[]);
            t.reads.push(path.clone());
            let mut body =
                "import test from 'node:test'; import assert from 'node:assert/strict';\n"
                    .to_owned();
            for n in 0..3 {
                let name = format!("case-{file}-{n}");
                body.push_str(&format!(
                    "test('{name}', () => assert.equal(21 * 2, 42));\n"
                ));
                t.criteria.push(Counterexample {
                    input: "21 * 2".into(),
                    expected: "42".into(),
                    case_name: name,
                    source: path.clone(),
                    required: true,
                });
            }
            fs::write(root.join(path), body).unwrap();
            tasks.push(t);
        }
        // The same optional record may be present in the approved plan. It
        // must not bring an unrelated file into this run's required checks.
        tasks[0].reads.push(unrelated.into());
        tasks[0].criteria.push(Counterexample {
            source: unrelated.into(),
            case_name: "outside-suite".into(),
            input: "throw".into(),
            expected: "UNRELATED_FAILURE".into(),
            required: false,
        });
        let stop = Arc::new(AtomicBool::new(false));
        let prepare = || {
            let mut work =
                Workspace::new(root.clone(), workspace::scan(&root, &spec.rules).unwrap());
            work.freeze(&tasks).unwrap();
            let view = View {
                cells: tasks.iter().cloned().map(Cell::from).collect(),
                ..Default::default()
            };
            let mut material = checks::material(&spec, &work, &stop).unwrap();
            assert!(!material.scoped_node);
            material.requested = review::requested_cases(&view, &work, 2);
            assert_eq!(material.requested.len(), 10);
            checks::verify(&spec, &work, &stop, &material.id).unwrap();
            material
        };
        let mut empty = prepare();
        empty.scoped_node = true;
        empty.requested.clear();
        let held = checks::run("node", 2, 1, empty, stop.clone());
        assert!(!held.ok && held.text.contains("没有可核对的必测反例文件"));
        assert_eq!(held.command, checks::SCOPED_NODE_LABEL);

        let mut scoped = prepare();
        scoped.scoped_node = true;
        let passed = checks::run("node", 2, 1, scoped, stop.clone());
        assert!(passed.ok, "{}", passed.text);
        assert_eq!(passed.command, checks::SCOPED_NODE_LABEL);
        assert!(passed.text.contains("本轮反例文件（3 份）"));
        assert!(!passed.text.contains("UNRELATED_FAILURE"));
        assert_eq!(passed.verified_cases.len(), 9);
        assert_eq!(passed.cases.len(), 9);

        let full = checks::run("node", 2, 2, prepare(), stop.clone());
        assert!(
            !full.ok && full.text.contains("UNRELATED_FAILURE"),
            "{}",
            full.text
        );
        assert_eq!(full.command, checks::command_label("node").unwrap());
        assert_eq!(passed.material_id, full.material_id);
        assert_eq!(passed.file_count, full.file_count);

        let path = root.join("tests/acceptance-1.test.mjs");
        let body = fs::read_to_string(&path).unwrap();
        fs::write(&path, body.replacen("assert.equal", "assert.notEqual", 1)).unwrap();
        let mut scoped = prepare();
        scoped.scoped_node = true;
        let failed = checks::run("node", 2, 3, scoped, stop.clone());
        assert!(!failed.ok && failed.cases.is_empty(), "{}", failed.text);
        assert_eq!(failed.failed_cases, ["case-1-0"], "{}", failed.text);
        assert!(!failed.text.contains("UNRELATED_FAILURE"));
        assert_ne!(failed.material_id, passed.material_id);
    }
}
