//! Test recipes are independent of reviewed task commands. Tests run only after the user has
//! inspected the current proposal and approved the selected test recipe.
use super::{
    evidence::Manifest,
    types::*,
    workspace::{self, Workspace},
};
use crate::agents::process;
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Instant,
};

mod scoped;

pub(super) const SCOPED_NODE_LABEL: &str =
    "node --permission --allow-fs-read=<副本> --test --test-isolation=none -- <本轮反例文件>";

pub fn command_label(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "static" => "静态检查 · 文本、JSON、冲突标记与 PPTX 结构",
        "node" => "node --permission --allow-fs-read=<副本> --test --test-isolation=none",
        "python" => "python -I -B -m unittest discover -v",
        "npm" => "npm --offline --ignore-scripts test",
        "cargo" => "cargo test --offline",
        _ => return None,
    })
}
pub struct Material {
    snapshot: Option<tempfile::TempDir>,
    pub static_result: Res<String>,
    total: usize,
    pub id: String,
    environment: String,
    failed_path: Option<String>,
    pub requested: Vec<Counterexample>,
    /// Only the host can select this for a run-specific Node acceptance check.
    pub(crate) scoped_node: bool,
}
fn check_text(path: &str, text: &str) -> Res<()> {
    if text
        .lines()
        .any(|l| l.starts_with("<<<<<<< ") || l.starts_with(">>>>>>> "))
    {
        return Err(format!("{path} 存在未解决的合并冲突"));
    }
    if path.to_lowercase().ends_with(".json") {
        serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).map_err(
            |e| {
                format!(
                    "{path} JSON 解析失败 · 第 {} 行第 {} 列",
                    e.line(),
                    e.column()
                )
            },
        )?;
    }
    Ok(())
}

fn validate(w: &Workspace, diagnostic: bool) -> Res<String> {
    if diagnostic {
        // The approved plan freezes exactly the files that may be read for diagnosis.
        let mut paths = w.base.keys().collect::<Vec<_>>();
        if paths.is_empty() {
            return Err("未指定可检查的文件".into());
        }
        paths.sort_unstable();
        for p in &paths {
            check_text(p, w.text(p).ok_or("无法读取指定文件")?)?;
        }
        return Ok(format!(
            "已检查读取清单中的 {} 份文件，仅检查合并冲突标记和 JSON 格式，未执行项目代码。",
            paths.len()
        ));
    }
    for a in w.changes.values() {
        check_text(&a.path, a.text())?;
        if a.description.is_some() {
            super::slides::verify(&a.bytes)?
        }
    }
    if w.changes.is_empty() {
        return Ok("无候选文件，未执行静态检查，也未执行项目代码。".into());
    }
    Ok(format!(
        "已检查 {} 个候选文件。仅检查静态结构，未执行项目代码。",
        w.changes.len()
    ))
}
pub fn material(spec: &Spec, w: &Workspace, stop: &AtomicBool) -> Res<Material> {
    collect(spec, w, stop, true)
}

/// Use exactly the same enumeration and byte selection for copying and validation.
/// Excluded (e.g. binary, sensitive) files are never copied or hashed as inputs.
pub fn verify(spec: &Spec, w: &Workspace, stop: &AtomicBool, expected: &str) -> Res<()> {
    if collect(spec, w, stop, false)?.id != expected {
        return Err("测试副本依赖或运行环境已变化，须重新授权并复验".into());
    }
    Ok(())
}

fn collect(spec: &Spec, w: &Workspace, stop: &AtomicBool, copy_files: bool) -> Res<Material> {
    let mut result = Material {
        snapshot: None,
        static_result: validate(w, spec.report_on_failure && spec.test == "static"),
        total: 0,
        failed_path: None,
        requested: Vec::new(),
        scoped_node: false,
        id: String::new(),
        environment: format!("{} / {} · {}", std::env::consts::OS, std::env::consts::ARCH, spec.test),
    };
    if let Err(reason) = &result.static_result {
        result.failed_path = w.changes.keys().find(|path| reason.starts_with(&format!("{path} "))).cloned();
    }
    let mut manifest = Manifest::default();
    manifest.part(&result.environment);
    manifest.part(command_label(&spec.test).unwrap_or_default());
    if spec.test == "static" || result.static_result.is_err() {
        if spec.report_on_failure {
            for path in w.base.keys().collect::<std::collections::BTreeSet<_>>() {
                manifest.file(path, w.base[path].as_deref());
                result.total += 1;
            }
        } else {
            for a in w.changes.values() {
                manifest.file(&a.path, Some(&a.bytes));
                result.total += 1;
            }
        }
        result.id = manifest.finish();
        return Ok(result);
    }
    if spec.permission != Access::Full {
        return Err("缺少项目测试授权".into());
    }
    let index = workspace::scan(&w.root, &spec.rules)?;
    if index.limited || w.index.limited {
        return Err("文件数量过多，无法完整制作测试副本，请选择更小的项目目录。".into());
    }
    let name = match spec.test.as_str() {
        "node" | "npm" => "node",
        "python" => "python",
        "cargo" => "cargo",
        _ => return Err("未知测试方式".into()),
    };
    if let Ok(exe) = program(name) {
        manifest.part(exe.to_string_lossy().as_bytes());
        if let Ok(meta) = exe.metadata() {
            manifest.part(format!("{}:{:?}", meta.len(), meta.modified().ok()));
        }
    }
    let dir = copy_files.then(process::workspace).transpose()?;
    let root = dir.as_ref().map(|d| d.path().join("task"));
    let mut size = 0;
    let mut copy = |p: &str, data: &[u8]| -> Res<()> {
        if stop.load(Ordering::Acquire) {
            return Err("测试已取消".into());
        }
        size += data.len();
        if size > 64 * 1024 * 1024 {
            return Err("允许测试的源文件超出 64 MiB，请选择子目录。".into());
        }
        manifest.file(p, Some(data));
        result.total += 1;
        let Some(root) = &root else { return Ok(()) };
        let file = root.join(workspace::relative(p)?);
        fs::create_dir_all(file.parent().ok_or("无效测试路径")?).map_err(|_| "创建测试目录失败")?;
        fs::write(&file, data).map_err(|_| format!("测试副本写入失败 · {p}"))?;
        Ok(())
    };
    for path in index.files.values().collect::<std::collections::BTreeSet<_>>() {
        if w.changes.contains_key(path) {
            continue;
        }
        if let Some(bytes) = w.base.get(path).and_then(Option::as_deref) {
            copy(path, bytes)?;
        } else if let Ok(Some(data)) = workspace::original(&w.root, path) {
            copy(path, &data)?
        }
    }
    for a in w.changes.values() {
        // Never join an absolute name to the test root. It would write to
        // the user's original file before the final confirmation.
        if !super::external::absolute(&a.path) { copy(&a.path, &a.bytes)?; }
    }
    result.id = manifest.finish();
    result.snapshot = dir;
    Ok(result)
}
fn program(name: &str) -> Res<PathBuf> {
    let path = which::which(name).map_err(|_| format!("未在系统 PATH 找到 {name}"))?;
    let path = fs::canonicalize(path).map_err(|_| "测试工具不可用")?;
    #[cfg(windows)]
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        return Err("测试工具必须是可执行文件".into());
    }
    Ok(path)
}
#[derive(Default)]
struct TestResults {
    passed: Vec<String>,
    failed: Vec<String>,
    process_failed: bool,
}

fn without_temp_dir(mut output: String, dir: &std::path::Path) -> String {
    // ESM stack traces use percent-encoded file URLs even on Windows.
    let path = workspace::display_root(dir);
    if let Ok(url) = tauri::Url::from_file_path(&path) {
        output = output.replace(url.as_str(), "<临时目录>");
    }
    output.replace(dir.to_string_lossy().as_ref(), "<临时目录>")
        .replace(&path, "<临时目录>")
        .replace(&path.replace('\\', "/"), "<临时目录>")
}

// A long test list used to crowd the first diagnostic out of the stored
// log. These lines are for human inspection only, never evidence of a pass.
fn public_log(output: &str, success: bool) -> String {
    let first = workspace::redact(output, 3600);
    if success || !first.ends_with("…（已截断）") {
        return first;
    }
    let mut errors = Vec::new();
    let mut cases = Vec::new();
    for line in output.lines().map(str::trim) {
        let lines = if cases.len() < 2 && (line.starts_with("✖ ") || line.starts_with("not ok ")) {
            &mut cases
        } else if errors.len() < 2 && ["SyntaxError", "TypeError", "ReferenceError", "AssertionError",
            "Error:", "Error [", "ModuleNotFoundError", "ImportError", "error[", "error:"]
            .iter().any(|prefix| line.starts_with(prefix)) {
            &mut errors
        } else {
            continue;
        };
        let line = workspace::redact(line, 240);
        if !first.contains(&line) && !lines.contains(&line) {
            lines.push(line);
        }
        if errors.len() == 2 && cases.len() == 2 { break; }
    }
    errors.extend(cases);
    if errors.is_empty() { first }
    else { format!("失败日志摘录（未核验）\n{}\n\n{first}", errors.join("\n")) }
}

#[test]
fn long_failures_keep_redacted_diagnostics_beyond_the_log_preview() {
    let output = format!("{}\nSyntaxError [ERR_INVALID_TYPESCRIPT_SYNTAX]: invalid sample\nError: api_key: SAMPLE_SECRET_123456789\n",
        "✔ sample passed\n".repeat(360) + "✖ a\n✖ b\n✖ c\n✖ d\n✖ e");
    let short = public_log(&output, false);
    assert!(short.contains("ERR_INVALID_TYPESCRIPT_SYNTAX"));
    assert!(short.contains("✖ a"));
    assert!(!short.contains("✖ c"));
    assert!(!short.contains("SAMPLE_SECRET"));
    assert!(!public_log(&output, true).contains("ERR_INVALID_TYPESCRIPT_SYNTAX"));
}

fn execute(case: &str, proof: Material, stop: &AtomicBool, results: &mut TestResults) -> Res<String> {
    let preflight = proof.static_result?;
    let Some(dir) = proof.snapshot else {
        if case == "node" && proof.scoped_node {
            return Err("缺少本轮反例文件的测试副本，未执行 Node 测试".into());
        }
        return Ok(preflight);
    };
    let root = dir.path().join("task");
    let node_files = (case == "node" && proof.scoped_node)
        .then(|| scoped::node_files(&root, &proof.requested))
        .transpose()?;
    let exe = program(match case {
        "node" | "npm" => "node",
        "python" => "python",
        "cargo" => "cargo",
        _ => return Err("未知测试方式".into()),
    })?;
    let prg = process::Program {
        entry: exe,
        host: None,
    };
    let mut cmd = prg.command(&root);
    cmd.env_clear();
    for k in [
        "SystemRoot",
        "WINDIR",
        "SystemDrive",
        "PATH",
        "PATHEXT",
        "ComSpec",
        "LANG",
        "ProgramFiles",
        "PROCESSOR_ARCHITECTURE",
    ] {
        if let Some(value) = std::env::var_os(k) {
            cmd.env(k, value);
        }
    }
    process::isolated(&mut cmd, dir.path())?;
    cmd.env("NO_COLOR", "1")
        .env("CI", "true")
        .env("PYTHONUTF8", "1")
        .env("CARGO_NET_OFFLINE", "true");
    let mut scope = String::new();
    match case {
        "node" => {
            cmd.arg("--permission")
                .arg(format!("--allow-fs-read={}", root.display()))
                .args(["--test", "--test-isolation=none"]);
            if let Some(files) = node_files {
                cmd.arg("--").args(&files);
                scope = format!(
                    "仅运行本轮反例文件（{} 份），未运行项目全套测试。\n{}\n",
                    files.len(),
                    files.join("、")
                );
            } else {
                scope = "按 Node 默认规则发现并运行项目测试。\n".into();
            }
        }
        "python" => {
            cmd.args(["-I", "-B", "-m", "unittest", "discover", "-v"]);
        }
        "cargo" => {
            let profile = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
            for (key, folder) in [("CARGO_HOME", ".cargo"), ("RUSTUP_HOME", ".rustup")] {
                let home = std::env::var_os(key)
                    .map(PathBuf::from)
                    .or_else(|| profile.as_ref().map(|p| PathBuf::from(p).join(folder)));
                if let Some(v) = home.filter(|p| p.is_dir()) {
                    cmd.env(key, v);
                }
            }
            cmd.args(["test", "--offline"]);
        }
        "npm" => {
            let npm = prg
                .entry
                .parent()
                .ok_or("未找到 npm")?
                .join("node_modules/npm/bin/npm-cli.js");
            if !npm.is_file() {
                return Err("Node 旁未找到 npm-cli.js".into());
            }
            // Node cannot reliably resolve its JS entry through a verbatim
            // Windows path (\\?\D:\...). Only strip this prefix after validating the file.
            cmd.arg(workspace::display_root(&npm))
                .args(["--offline", "--ignore-scripts", "test"]);
        }
        _ => return Err("未知检查方式".into()),
    }
    let out = process::run_cancellable(&mut cmd, dir.path(), None, 120, stop)?;
    let output = without_temp_dir(format!("{}\n{}", out.out, out.err), dir.path());
    // A failed run with zero passes is not an empty suite. Classify it
    // from the process result before truncating the human-readable log.
    results.process_failed = !out.success;
    if !out.success {
        results.failed.extend(proof.requested.iter()
            .filter(|c| super::review::failed(case, &output, c))
            .map(|c| c.case_name.clone()));
    }
    let no_tests = (case == "node"
        && output
            .lines()
            .any(|s| s.ends_with("tests 0") || s.ends_with("pass 0")))
        || (case == "python" && output.contains("Ran 0 tests"))
        || (case == "cargo"
            && output.contains("running 0 tests")
            && !output
                .lines()
                .any(|s| s.starts_with("test result: ok.") && !s.contains(" 0 passed;")));
    let text = format!(
        "{scope}测试副本含 {} 份文件，仅覆盖项目内文件。{}\n{}",
        proof.total,
        if !out.success {
            "测试进程失败"
        } else if no_tests {
            "没有实际通过的测试"
        } else {
            "进程退出码为 0"
        },
        public_log(&output, out.success)
    );
    if out.success && !no_tests {
        results.passed.extend(proof.requested.iter().filter(|c| super::review::passed(case,&output,c))
            .map(super::review::key));
        Ok(text)
    } else {
        Err(text)
    }
}
pub fn run(case: &str, stage: usize, attempt: usize, mut m: Material, stop: Arc<AtomicBool>) -> Proof {
    let start = Instant::now();
    let command = if case == "node" && m.scoped_node {
        // Optional cases cannot widen the set of executable files or receive
        // credit for a matching name in a different test file.
        m.requested.retain(|c| c.required);
        SCOPED_NODE_LABEL
    } else {
        command_label(case).unwrap_or("未知检查")
    };
    let failed_path = m.failed_path.clone();
    let material_id = m.id.clone();
    let file_count = m.total;
    let environment = m.environment.clone();
    let names = m.requested.iter().map(|c|(super::review::key(c),c.case_name.clone())).collect::<Vec<_>>();
    let mut results = TestResults::default();
    let res = execute(case, m, &stop, &mut results);
    let TestResults { passed: cases, failed: failed_cases, process_failed } = results;
    let skipped = case == "static" && file_count == 0 && res.is_ok();
    // A process error or a stack frame does not establish which writer
    // introduced a defect. Only host checks can name a path directly.
    let failure = res.as_ref().err().map(|_| {
        if failed_path.is_some() { FailureKind::Defect }
        else if process_failed { FailureKind::Clarify }
        else { FailureKind::TestEvidence }
    });
    let verified_cases = names.into_iter().filter_map(|(key,name)| cases.contains(&key).then_some(name)).collect();
    Proof {
        verified_cases, failed_cases, cases, failure, failed_path, material_id, file_count, environment,
        stage,
        attempt,
        command: command.into(),
        skipped,
        ok: !skipped && res.is_ok(),
        text: res.unwrap_or_else(|e| e),
        elapsed: start.elapsed().as_millis() as u64,
        ..Default::default()
    }
}
