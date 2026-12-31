//! Explicit project commands are independent of the isolated test recipe.
//! The host runs only the user-reviewed executable and argument vector.
//! An agent reply, retry, or historical plan cannot create a new command.
use super::{evidence, external, types::*, workspace, Run};
use crate::agents::process;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::Path, sync::Arc};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Resolved {
    program: String,
    cwd: String,
    args: Vec<String>,
    identity: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Receipt {
    pub program: String,
    pub cwd: String,
    pub ok: bool,
    pub output: String,
}

pub(super) type Approved = HashMap<String, Vec<Resolved>>;

fn valid_arg(s: &str) -> bool {
    s.len() <= 4096 && !workspace::sensitive(s) && !s.chars().any(|c|
        c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200b}'..='\u{200f}'))
}

pub(super) fn allowed(spec: &Spec) -> bool {
    !spec.analysis_only() && spec.permission == Access::Full
        && spec.rules.iter().all(|r| r.access == Access::Full)
        && ![
            "不执行命令",
            "禁止执行命令",
            "不得执行命令",
            "不要执行命令",
            "不运行命令",
            "禁止运行命令",
            "不执行代码",
        ]
        .iter()
        .any(|s| spec.goal.contains(s))
        && super::plan::file_boundary(&spec.goal) == super::plan::FileBoundary::Normal
}

pub(super) fn validate(spec: &Spec, task: &Task) -> Res<()> {
    if task.commands.is_empty() {
        return Ok(());
    }
    if !external::can_inspect(spec, task)
        || !allowed(spec)
        || !matches!(
            spec.stage(task.stage)?.kind,
            Kind::Build | Kind::Analysis | Kind::Test
        )
    {
        return Err(
            "本机命令需要完全权限的分析、开发或测试任务，不能违反用户限制或受限模块规则".into(),
        );
    }
    if task.commands.len() > 4 {
        return Err("单项任务最多申请 4 条本机命令".into());
    }
    for item in &task.commands {
        if item.program.trim().is_empty()
            || item.program.trim() != item.program
            || item.args.len() > 64
            || item.args.iter().map(String::len).sum::<usize>() > 12000
            || !valid_arg(&item.program)
            || !valid_arg(&item.cwd)
            || !item.args.iter().all(|arg| valid_arg(arg))
            || (!external::absolute(&item.program) && item.program.contains(['/', '\\', ':']))
            || item.program.starts_with(['\\', '/']) && cfg!(windows)
        {
            return Err("请提供本机程序名或可执行文件的绝对路径、独立的参数列表及工作目录。禁止凭据、设备路径与控制字符".into());
        }
    }
    Ok(())
}

pub(super) fn resolve(spec: &Spec, item: &Request) -> Res<Resolved> {
    let cwd = external::cwd(&spec.root, &item.cwd)?;
    let program = which::which(&item.program)
        .ok()
        .and_then(|p| p.canonicalize().ok())
        .ok_or_else(|| format!("未找到本机可执行程序 · {}", item.program))?;
    let visible = workspace::display_root(&program);
    if !program.is_absolute()
        || !program.is_file()
        || !valid_arg(&visible)
        || (cfg!(windows)
            && (visible.starts_with(['\\', '/'])
                || visible.starts_with("UNC\\")
                || !visible.to_ascii_lowercase().ends_with(".exe")))
    {
        return Err("请选择本机可执行文件。Windows 脚本请明确指定解释器和脚本参数".into());
    }
    // Bind the approval to the resolved executable, not just its PATH alias.
    let stat = program.metadata().map_err(|_| "本机程序不可用")?;
    let identity = evidence::digest(format!("{}:{:?}", stat.len(), stat.modified().ok()));
    Ok(Resolved {
        program: visible,
        cwd: workspace::display_root(&cwd),
        args: item.args.clone(),
        identity,
    })
}

fn execute(spec: &Spec, cmd: &Resolved, stop: &std::sync::atomic::AtomicBool) -> Res<Receipt> {
    let request = Request {
        program: cmd.program.clone(),
        cwd: cmd.cwd.clone(),
        args: cmd.args.clone(),
    };
    if &resolve(spec, &request)? != cmd {
        return Err("本机命令的程序或运行目录已变化，请重新批准".into());
    }
    let tmp = process::workspace()?;
    let tool = process::Program {
        entry: cmd.program.clone().into(),
        host: None,
    };
    let mut child = tool.command(Path::new(&cmd.cwd));
    child.args(&cmd.args);
    // Only the reviewed program chooses how to interpret arguments. No
    // wrapping shell, inherited provider credentials, or interactive stdin.
    child.env("NO_COLOR", "1").env("GIT_TERMINAL_PROMPT", "0");
    let result = process::run_cancellable(&mut child, tmp.path(), None, 120, stop)?;
    let raw = format!("{}\n{}", result.out, result.err);
    let mut output = workspace::redact(raw.trim(), 12000);
    if raw.chars().count() > 12000 {
        output.push_str("\n命令输出过长，仅展示节选，不能据此认定已完整核验。");
    }
    Ok(Receipt {
        program: cmd.program.clone(),
        cwd: cmd.cwd.clone(),
        ok: result.success,
        output,
    })
}

/// Run once at the first real dispatch, before calling the model. Consumption
/// precedes process creation. A cancellation or lost response cannot replay it.
pub(super) async fn collect(run: &Arc<Run>, index: usize) -> Res<()> {
    let _serial = run.command_gate.lock().await;
    run.ready().await?;
    let task = {
        let v = run.view.lock().unwrap();
        let cell = &v.cells[index];
        if cell.command_results.len() == cell.task.commands.len() {
            return Ok(());
        }
        cell.task.clone()
    };
    validate(&run.spec, &task)?;
    let approved = run
        .work
        .lock()
        .unwrap()
        .approved_commands
        .remove(&task.task_id)
        .ok_or("本机命令可能已执行，未重复运行。需要重新批准计划")?;
    if approved.len() != task.commands.len() {
        return Err("已批准的本机命令数量已变化".into());
    }
    for (i, cmd) in approved.into_iter().enumerate() {
        run.ready().await?;
        run.view.lock().unwrap().event(format!(
            "任务 #{} · 正在执行已批准的本机命令 {}/{} · {}",
            index + 1,
            i + 1,
            task.commands.len(),
            cmd.program
        ));
        run.live.slot(index + 1).note("正在运行已批准的本机命令");
        let r = run.clone();
        let receipt = tokio::task::spawn_blocking(move || execute(&r.spec, &cmd, &r.stop))
            .await
            .map_err(|_| "本机命令进程异常，请核对后再试")??;
        let mut v = run.view.lock().unwrap();
        v.event(format!(
            "任务 #{} · 本机命令 {} · {}",
            index + 1,
            i + 1,
            if receipt.ok {
                "进程成功退出"
            } else {
                "进程返回失败"
            }
        ));
        v.cells[index].command_results.push(receipt);
    }
    run.checkpoint()
}
