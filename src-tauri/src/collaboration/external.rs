//! Full-access plans can name local files outside the project. Keep absolute
//! names out of relative joins (in particular the disposable test copy). Only
//! user-supplied goals contribute names before approval, never model replies.
use super::{evidence, local_command, plan, types::*, workspace};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub(super) fn absolute(name: &str) -> bool {
    Path::new(name).is_absolute()
}

pub(super) fn requested(task: &Task) -> bool {
    !task.commands.is_empty() || task.reads.iter().chain(&task.writes).any(|p| absolute(p))
}

fn restricted(goal: &str) -> bool {
    plan::file_boundary(goal) != plan::FileBoundary::Normal
        || [
            "禁止读取文件",
            "不读取文件",
            "不读文件",
            "禁止读取外部",
            "禁止访问外部",
            "仅限项目内",
        ]
        .iter()
        .any(|p| goal.contains(p))
}

pub(super) fn planner_allowed(spec: &Spec) -> bool {
    spec.permission == Access::Full
        && spec.stages.iter().any(|stage| {
            stage.access == Access::Full
                && spec.members.iter().enumerate().any(|(i, member)| {
                    member.access == Access::Full && (stage.pinned == 0 || i + 1 == stage.pinned)
                })
        })
        && !restricted(&spec.goal)
}

// Local drive paths only. Match the ordinary project filter, including
// credentials, device names, streams, hidden folders and bidi controls.
// TEMP itself may be under AppData. Never exempt any component below TEMP.
fn local(raw: &str) -> Res<String> {
    let path = raw.replace('\\', "/");
    let bytes = path.as_bytes();
    #[cfg(windows)]
    let prefix = if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && &bytes[1..3] == b":/" {
        3
    } else {
        return Err("外部路径须为本机盘符绝对路径，不支持设备路径或网络共享".into());
    };
    #[cfg(not(windows))]
    let prefix = if bytes.first() == Some(&b'/') {
        1
    } else {
        return Err("外部路径须为本机绝对路径".into());
    };
    let temp = workspace::display_root(&std::env::temp_dir()).replace('\\', "/");
    let temp = temp.trim_end_matches('/');
    let start = if temp.len() > prefix
        && path
            .get(..temp.len())
            .is_some_and(|p| p.eq_ignore_ascii_case(&temp))
        && bytes.get(temp.len()) == Some(&b'/')
    {
        temp.len() + 1
    } else {
        prefix
    };
    if path.contains("//") || workspace::sensitive(&path) {
        return Err("外部路径不合法或可能包含敏感信息".into());
    }
    workspace::checked_name(&path[start..], true)?;
    Ok(path)
}

fn key(path: &Path) -> String {
    workspace::display_root(path)
        .replace('\\', "/")
        .to_lowercase()
}

/// An absolute spelling of a project file must obey the same index and
/// module rules as its relative spelling, even for a fully trusted member.
pub(super) fn normalize(root: &Path, raw: &str, cap: Access) -> Res<String> {
    if !absolute(raw) {
        return workspace::relative(raw);
    }
    if cap != Access::Full {
        return Err(
            "外部文件需要项目、成员、阶段和任务均为完全权限。读写和只读仅限项目内相对路径。".into(),
        );
    }
    let normalized = raw.replace('\\', "/");
    let project = workspace::display_root(root).replace('\\', "/") + "/";
    if normalized
        .to_lowercase()
        .starts_with(&project.to_lowercase())
    {
        let rel = normalized
            .split('/')
            .skip(project.matches('/').count())
            .collect::<Vec<_>>()
            .join("/");
        return workspace::relative(&rel);
    }
    local(&normalized)
}

fn directory(path: &Path) -> Res<PathBuf> {
    let raw = workspace::display_root(path);
    let real = workspace::root(&raw)?;
    if key(&real) != key(path) {
        return Err("外部目录为路径别名，请使用实际路径".into());
    }
    Ok(real)
}

/// Resolve only after approval. Check the nearest existing directory again
/// on every access, including preview, rollback, and final acceptance.
pub(super) fn file(project: &Path, path: &str) -> Res<PathBuf> {
    if normalize(project, path, Access::Full)? != path || !absolute(path) {
        return Err("外部文件范围已改变".into());
    }
    let name = Path::new(path);
    let parent = name
        .ancestors()
        .skip(1)
        .find(|p| p.exists())
        .ok_or("外部文件缺少可用的父目录")?;
    let real = workspace::checked_directory(&workspace::display_root(parent), true)?;
    if key(&real) != key(parent) {
        return Err("请使用外部文件的实际路径".into());
    }
    let tail = name
        .strip_prefix(parent)
        .map_err(|_| "外部文件路径不完整")?;
    let checked = workspace::checked_file(&real, &workspace::display_root(tail), true)?;
    if key(&checked) != key(name) || workspace::contains(&key(project), &key(&checked)) {
        return Err("外部文件解析到了其他位置".into());
    }
    Ok(checked)
}

pub(super) fn cwd(project: &str, raw: &str) -> Res<PathBuf> {
    let base = workspace::root(project)?;
    if raw.is_empty() || raw == "." {
        return Ok(base);
    }
    let path = if absolute(raw) {
        let clean = raw.trim_end_matches(['\\', '/']);
        if key(Path::new(clean)) == key(&base) {
            return Ok(base);
        }
        PathBuf::from(local(clean)?)
    } else {
        base.join(workspace::relative(raw)?)
    };
    directory(&path)
}

// Do not split on spaces inside quoted or pasted Windows names. Normal
// Chinese prose often joins the name directly to “目录下…” or “中的…”.
fn candidates(text: &str) -> impl Iterator<Item = &str> {
    text.char_indices().filter_map(move |(i, _)| {
        let tail = &text[i..];
        #[cfg(windows)]
        let start = matches!(tail.as_bytes(), [letter, b':', b'/' | b'\\', ..] if letter.is_ascii_alphabetic());
        #[cfg(not(windows))]
        let start = tail.starts_with('/') && !tail.starts_with("//")
            && !text[..i].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric() || "/_.-".contains(c));
        if !start { return None; }
        let part = tail.split(['\n','\r','\t','"','\'','\u{60}','「','」','“','”','，','。','；','、','！','？','）','》','<','>','|','*','?']).next()?;
        (part.len() <= 1024).then_some(part.trim_end_matches([' ', '\\', '/']))
    })
}

fn mentioned(project: &Path, text: &str) -> Option<PathBuf> {
    let mut names = vec![text];
    for ending in [
        "目录",
        "文件夹",
        "下面",
        "下的",
        "中的",
        "里的",
        "下所有",
        "下相关",
        "以及",
        " 和",
        " 中",
        " 下",
        " ",
        ",",
        ";",
        ")",
        "。",
    ] {
        if let Some((head, _)) = text.rsplit_once(ending) {
            names.push(head.trim_end_matches([' ', '\\', '/']));
        }
    }
    names.sort_by_key(|s| std::cmp::Reverse(s.len()));
    names.dedup();
    for candidate in names {
        let Ok(name) = local(candidate) else {
            continue;
        };
        let path = Path::new(&name);
        if workspace::contains(&key(project), &key(path))
            || workspace::contains(&key(path), &key(project))
        {
            continue;
        }
        if path.is_dir() {
            if let Ok(real) = directory(path) {
                return Some(real);
            }
        } else if path.is_file() && file(project, &name).is_ok() {
            return Some(path.to_owned());
        }
    }
    None
}

/// A planning hint, not a grant. The planner receives file names only.
/// Never scan the whole drive or follow a path supplied by the planner.
pub(super) fn inventory(spec: &Spec, root: &Path, user: &str) -> String {
    if !planner_allowed(spec)
        || !spec
            .member(spec.main)
            .is_ok_and(|m| m.access == Access::Full)
        || restricted(user)
    {
        return String::new();
    }
    let mut lines = String::new();
    let mut seen = HashSet::new();
    for path in candidates(user).take(12).filter_map(|s| mentioned(root, s)) {
        if !seen.insert(key(&path)) {
            continue;
        }
        let name = workspace::display_root(&path).replace('\\', "/");
        if path.is_dir() {
            if let Ok(index) = workspace::scan_files(&path, &[], true) {
                lines.push_str(&format!(
                    "\n外部目录 {name}/（以下为该目录内的文件名，写入计划时请补全绝对路径）\n"
                ));
                lines.push_str(&index.shortlist(user));
                if index.limited {
                    lines.push_str("此目录只列出部分可见文件。\n");
                }
            }
        } else {
            lines.push_str(&format!("\n外部文件 {name}\n"));
        }
        if seen.len() == 4 {
            break;
        }
    }
    lines
}

/// A full-access worker can discover a file after the plan is approved,
/// including when the lead itself is restricted. Do not copy this material
/// into a different worker's prompt or persist a second copy in the View.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Observation {
    pub path: String,
    pub directory: bool,
    digest: String,
}

pub(super) fn can_inspect(spec: &Spec, task: &Task) -> bool {
    spec.permitted(task) == Ok(Access::Full) && !restricted(&spec.goal) && !restricted(&task.goal)
}

pub(super) fn inspect(
    spec: &Spec,
    task: &Task,
    root: &Path,
    raw: &str,
) -> Res<(Observation, String)> {
    inspect_source(spec, task, root, raw, None)
}

fn inspect_source(
    spec: &Spec,
    task: &Task,
    root: &Path,
    raw: &str,
    preview: Option<&workspace::Workspace>,
) -> Res<(Observation, String)> {
    if !can_inspect(spec, task) {
        return Err("未授权补读外部文件".into());
    }
    let name = normalize(root, raw, spec.permitted(task)?)?;
    if !absolute(&name) || workspace::contains(&name.to_lowercase(), &key(root)) {
        return Err("补读不能跨越项目内的文件清单和模块规则".into());
    }
    let path = Path::new(&name);
    let is_dir = path.is_dir();
    let body = if is_dir {
        let dir = directory(path)?;
        let mut index = workspace::scan_files(&dir, &[], true)?;
        // Compare with the pre-preview view of the directory. Only delete
        // names added by *our own* preview from this in-memory listing.
        // Workspace::apply independently checks their exact bytes.
        if let Some(w) = preview {
            let prefix = format!("{}/", name.to_lowercase());
            for (path, old) in &w.preview_backup {
                if old.is_none() {
                    if let Some(rel) = path.to_lowercase().strip_prefix(&prefix) {
                        index.files.remove(rel);
                    }
                }
            }
        }
        let names = index.shortlist(&task.goal);
        format!(
            "目录 {name} · {} 个可见文件（可能只展示其中一部分）\n{names}",
            index.files.len()
        )
    } else {
        let target = file(root, &name)?;
        let raw = match preview.and_then(|w| {
            w.preview_backup
                .iter()
                .find(|(p, _)| p.to_lowercase() == name.to_lowercase())
        }) {
            Some((_, old)) => old.clone(),
            None => workspace::read_original(target, &name).map_err(ActionError::into_message)?,
        }
        .ok_or_else(|| format!("外部文件不存在 · {name}"))?;
        String::from_utf8(raw).map_err(|_| "外部文件不是 UTF-8 文本")?
    };
    let digest = evidence::digest(&body);
    Ok((
        Observation {
            path: name,
            directory: is_dir,
            digest,
        },
        body,
    ))
}

pub(super) fn verify(spec: &Spec, w: &workspace::Workspace, cell: &Cell) -> Res<()> {
    for old in &cell.external_reads {
        let (current, _) = inspect_source(spec, &cell.task, &w.root, &old.path, Some(w))?;
        if current.digest != old.digest || current.directory != old.directory {
            return Err(format!(
                "前置检查发现外部补读资料已变化，请重新核对 · {}",
                old.path
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Serialize)]
pub(super) struct Entry {
    task: usize,
    member: String,
    reads: Vec<String>,
    writes: Vec<String>,
    commands: Vec<local_command::Resolved>,
}

#[derive(Debug, Serialize)]
pub struct Scope {
    pub(super) id: String,
    entries: Vec<Entry>,
}

/// Approval is bound to the reviewed plan, recipient, run and executable
/// identity. A prior run or an edited command can never reuse the receipt.
pub(super) fn approve(
    spec: &Spec,
    view: &View,
    tasks: &[Task],
    supplied: Option<&str>,
    action: &str,
) -> Result<local_command::Approved, ActionError> {
    let mut entries = Vec::new();
    for (i, t) in tasks
        .iter()
        .enumerate()
        .filter(|(_, t)| t.enabled && requested(t))
    {
        if spec.permitted(t)? != Access::Full {
            return Err("该任务没有完全权限".into());
        }
        let external = |paths: &[String]| paths.iter().filter(|s| absolute(s)).cloned().collect();
        entries.push(Entry {
            task: i + 1,
            member: spec.member(t.model)?.label.clone(),
            reads: external(&t.reads),
            writes: external(&t.writes),
            commands: t
                .commands
                .iter()
                .map(|cmd| local_command::resolve(spec, cmd))
                .collect::<Res<_>>()?,
        });
    }
    if entries.is_empty() {
        return Ok(Default::default());
    }
    let id = evidence::digest(
        serde_json::to_vec(&(&view.id, view.version, action, tasks, &entries))
            .map_err(|_| "完全权限清单无法序列化")?,
    );
    if supplied != Some(&id) {
        return Err(ActionError::External {
            scope: Box::new(Scope { id, entries }),
        });
    }
    Ok(entries
        .into_iter()
        .filter(|e| !e.commands.is_empty())
        .map(|e| (tasks[e.task - 1].task_id.clone(), e.commands))
        .collect())
}
