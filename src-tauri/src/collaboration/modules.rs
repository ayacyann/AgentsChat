//! Optional one-level module ownership. A module adds dependencies to an
//! ordinary approved task, never a worker, permission, subplan or lease.
use super::{evidence, types::*, workspace, Workspace};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Assignment {
    pub name: String,
    /// The member executing this concrete task is also the module owner.
    pub owner: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IndexCheck {
    pub path: String,
    pub export_module: String,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Integration {
    pub criterion: String,
    #[serde(default)]
    pub index: Option<IndexCheck>,
}

pub const GUIDE: &str = r#"
启用一层模块协作。单项或无集成需求时仍使用普通 tasks。仅当需要验收组合交付时，在至少两项 analysis/build/slides 任务上加 module，例如 {"name":"导出","owner":true}。每个模块最后一项且仅这一项 owner 为 true，由该任务的执行模型负责核对接口与未决事项，注明核对要求，其他子任务先完成。所有协调工作都必须是已列出的任务，禁止子计划。最后一次写入后的一个独立 review 任务上加 integration，例如 {"criterion":"导出文件与索引逐项匹配"}。集成审查者不能参与模块交付。若要求索引用 JSON 字符串数组精确列出导出模块全部写入文件的相对路径，可在 integration 中加 "index":{"path":"index.json","exportModule":"导出"}，索引应为另一模块的获准产物。总数仍不得超过 16 项。
"#;

fn same_actor(s: &Spec, a: usize, b: usize) -> Res<bool> {
    let a = &s.member(a)?.route;
    let b = &s.member(b)?.route;
    Ok(a.id == b.id
        || (a.model == b.model && a.engine == b.engine && a.base == b.base && a.auth == b.auth))
}
fn group(t: &Task) -> Option<&str> {
    t.module.as_ref().map(|m| m.name.as_str())
}

/// Called after path normalization and again on edited and restored plans.
/// Only earlier task positions can be added as prerequisites.
pub fn expand(spec: &Spec, tasks: &mut [Task]) -> Res<()> {
    for task in tasks.iter_mut() {
        task.module_after.clear();
    }
    if !tasks
        .iter()
        .any(|t| t.module.is_some() || t.integration.is_some())
    {
        return Ok(());
    }
    if !spec.module_mode || spec.report_on_failure {
        return Err("当前工作流未启用模块协作，请移除分组或调整设置后重新规划".into());
    }
    let mut members: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    let mut audit = None;
    for (i, t) in tasks.iter().enumerate() {
        if !t.enabled && (t.module.is_some() || t.integration.is_some()) {
            return Err("分组任务被停用，请先调整模块与集成范围再批准".into());
        }
        if let Some(m) = &t.module {
            if !matches!(
                spec.stage(t.stage)?.kind,
                Kind::Analysis | Kind::Build | Kind::Slides
            ) || m.name.trim() != m.name
                || m.name.is_empty()
                || m.name.chars().count() > 40
                || m.name
                    .chars()
                    .any(|c| c.is_control() || matches!(c, '/' | '\\' | '>' | '›'))
                || workspace::sensitive(&m.name)
            {
                return Err("仅分析或交付任务可加入一层模块，名称须为 1 到 40 字，不能嵌套".into());
            }
            members.entry(m.name.clone()).or_default().push(i);
        }
        if let Some(check) = &t.integration {
            if audit.is_some()
                || spec.stage(t.stage)?.kind != Kind::Review
                || t.module.is_some()
                || check.criterion.trim().is_empty()
                || check.criterion.chars().count() > 600
                || workspace::sensitive(&check.criterion)
                || !t.writes.is_empty()
            {
                return Err("分组计划需要一个只读集成审查任务及明确的集成判据".into());
            }
            audit = Some(i);
        }
    }
    let audit = audit.ok_or("分组后请指定最终的独立集成审查任务")?;
    if members.values().map(Vec::len).sum::<usize>() < 2 {
        return Err("单项任务应直接派发，无需模块分组".into());
    }
    let review_stage = tasks[audit].stage;
    let reviewer = tasks[audit].model;
    let mut edges = vec![];
    for (name, indices) in &members {
        let (&last, children) = indices.split_last().unwrap();
        if !tasks[last].module.as_ref().unwrap().owner
            || children
                .iter()
                .any(|&i| tasks[i].module.as_ref().unwrap().owner)
        {
            return Err(format!(
                "模块「{name}」须由末项的执行者负责接口核对，且只能指定一位负责人"
            ));
        }
        for &i in indices {
            if i >= audit || tasks[i].stage >= review_stage {
                return Err("集成审查必须位于所有子交付之后".into());
            }
            if same_actor(spec, reviewer, tasks[i].model)? {
                return Err("集成审查需另选未参与子交付的成员".into());
            }
            edges.push((audit, i));
        }
        for &i in children {
            edges.push((last, i));
        }
    }
    if tasks
        .iter()
        .any(|t| t.enabled && !t.writes.is_empty() && t.stage >= review_stage)
    {
        return Err("集成审查后仍有写入任务，请调整阶段重新确认".into());
    }
    if let Some(index) = &tasks[audit].integration.as_ref().unwrap().index {
        let path = workspace::relative(&index.path)?;
        let writers = tasks
            .iter()
            .filter(|t| t.enabled && t.writes.contains(&path))
            .collect::<Vec<_>>();
        if path != index.path
            || !path.to_ascii_lowercase().ends_with(".json")
            || writers.len() != 1
            || group(writers[0]).is_none_or(|n| n == index.export_module)
            || !members.contains_key(&index.export_module)
        {
            return Err("索引必须是另一模块唯一声明的 JSON 文件，导出模块须在当前计划中".into());
        }
        let exports = exported(tasks.iter(), &index.export_module);
        if exports.is_empty()
            || tasks.iter().any(|t| {
                t.enabled
                    && group(t) != Some(&index.export_module)
                    && t.writes.iter().any(|p| exports.contains(p))
            })
        {
            return Err("导出清单应来自一个具有独立写入范围的模块".into());
        }
    }
    for (target, source) in edges {
        let t = &mut tasks[target];
        if !t.after.contains(&(source + 1)) {
            t.module_after.push(source + 1);
            t.module_after.sort_unstable();
        }
    }
    Ok(())
}

fn exported<'a>(tasks: impl Iterator<Item = &'a Task>, name: &str) -> BTreeSet<String> {
    tasks
        .filter(|t| t.enabled && group(t) == Some(name))
        .flat_map(|t| t.writes.iter().cloned())
        .collect()
}

/// A sibling finishing first does not make it an input to an independent
/// module. Keep ungrouped handoffs, the module's own full messages, and
/// all declared dependencies (including the edges added for shared files).
/// Ungrouped tasks such as integration and final review see all results.
pub fn upstream<'a>(v: &'a View, task: &Task) -> impl Iterator<Item = &'a Cell> {
    let mut required = BTreeSet::new();
    if task.module.is_some() {
        let mut pending: Vec<_> = task.dependencies().copied().collect();
        while let Some(n) = pending.pop() {
            if required.insert(n) {
                if let Some(c) = n.checked_sub(1).and_then(|i| v.cells.get(i)) {
                    pending.extend(c.task.dependencies());
                }
            }
        }
    }
    let target = group(task).map(str::to_owned);
    let stage = task.stage;
    v.cells.iter().enumerate().filter_map(move |(i, c)| {
        (c.state == "done"
            && c.task.stage <= stage
            && (target.is_none()
                || c.task.module.is_none()
                || target.as_deref() == group(&c.task)
                || required.contains(&(i + 1))))
        .then_some(c)
    })
}

pub fn context(v: &View, t: &Task) -> String {
    if let Some(check) = &t.integration {
        let inputs=v.cells.iter().filter(|c|c.task.enabled && c.task.module.is_some()).map(|c|{
            serde_json::json!({"module":c.task.module,"taskId":c.task.task_id,"title":c.task.title,
                "writes":c.task.writes,"evidenceId":c.evidence.as_ref().map(|e|&e.evidence_id)})
        }).collect::<Vec<_>>();
        return format!("\n本轮集成判据 {}\n逐一核对模块接口和组合版本。通过时用 evidenceRefs 引用以下所有子交付的 evidenceId，不能引用旧版或仅凭各自通过就签收。{}\n",
            check.criterion,serde_json::to_string(&inputs).unwrap());
    }
    if let Some(m) = t.module.as_ref().filter(|m| m.owner) {
        let related = v
            .cells
            .iter()
            .filter(|c| c.task.enabled && group(&c.task) == Some(&m.name))
            .map(|c| (&c.task.title, &c.task.writes))
            .collect::<Vec<_>>();
        return format!("\n你是模块「{}」的负责人。本任务同时核对模块内各项的接口、结果和未决风险，并写入公开说明。仅在自己的任务范围执行，不得改派、扩权或代替独立验收。模块交付清单 {}\n",
            m.name,serde_json::to_string(&related).unwrap());
    }
    String::new()
}

pub(super) fn valid<'a>(v: &View, c: &'a Cell) -> Option<&'a Stamp> {
    c.evidence.as_ref().filter(|e| {
        c.state == "done"
            && e.accepted
            && e.run_id == v.id
            && e.task_id == c.task.task_id
            && e.attempt == c.attempt
            && e.spec_version == v.spec_version
    })
}

pub fn covers(v: &View, r: &ReviewReport) -> bool {
    v.cells
        .iter()
        .filter(|c| c.task.enabled && c.task.module.is_some())
        .all(|c| valid(v, c).is_some_and(|e| r.evidence_refs.contains(&e.evidence_id)))
}

/// A deterministic contract is optional. Verify actual approved candidate bytes
/// even if a model claims all parts passed. Never read a path supplied by an index.
pub fn mismatch(v: &View, w: &Workspace, t: &Task) -> Option<Failure> {
    let index = t.integration.as_ref()?.index.as_ref()?;
    let Some(writer) = v
        .cells
        .iter()
        .position(|c| c.task.enabled && c.task.writes.contains(&index.path))
    else {
        return Some(Failure::new(
            v,
            FailureKind::Clarify,
            "集成检查缺少索引交付任务，请核对分工",
        ));
    };
    let expected = exported(v.cells.iter().map(|c| &c.task), &index.export_module);
    let exists = |p: &str| w.changes.contains_key(p) || w.base.get(p).is_some_and(Option::is_some);
    if expected.is_empty() || expected.iter().any(|p| !exists(p)) {
        return Some(Failure::new(
            v,
            FailureKind::Clarify,
            "集成检查找不到已声明的导出文件，请核对交付范围",
        ));
    }
    let raw = w
        .changes
        .get(&index.path)
        .map(|a| a.bytes.as_slice())
        .or_else(|| w.base.get(&index.path).and_then(Option::as_deref));
    let names = raw.and_then(|data| {
        serde_json::from_slice::<Vec<String>>(data.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(data))
            .ok()
    });
    let why = if let Some(names) = names {
        let n = names.len();
        let actual = names.into_iter().collect::<BTreeSet<_>>();
        if actual == expected && n == actual.len() {
            return None;
        }
        format!(
            "索引多出 {} 项，缺少 {} 项，重复 {} 项",
            actual.difference(&expected).count(),
            expected.difference(&actual).count(),
            n - actual.len()
        )
    } else {
        "索引必须是文件相对路径组成的 JSON 字符串数组".into()
    };
    let detail = format!(
        "宿主集成检查未通过 · {} · {}。仅修正索引，预期路径为 {}",
        index.path,
        why,
        serde_json::to_string(&expected).unwrap()
    );
    let mut issue = Failure::worker(v, writer, FailureKind::Defect, &detail);
    issue.paths = vec![index.path.clone()];
    Some(issue)
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    name: String,
    owner: usize,
    task_ids: Vec<String>,
    version: Option<String>,
    state: String,
    completed: usize,
}

impl Status {
    pub fn integrated(&self) -> bool {
        self.state == "integrated"
    }
}

pub fn status(v: &View) -> Vec<Status> {
    let mut grouped: BTreeMap<&str, Vec<&Cell>> = BTreeMap::new();
    for c in v.cells.iter().filter(|c| c.task.enabled) {
        if let Some(name) = group(&c.task) {
            grouped.entry(name).or_default().push(c);
        }
    }
    let integrated = v.cells.iter().any(|c| {
        c.task.integration.is_some()
            && c.task.enabled
            && valid(v, c).is_some_and(|e| {
                e.snapshot_id == v.snapshot_id
                    && v.cells
                        .iter()
                        .filter(|child| child.task.enabled && child.task.module.is_some())
                        .all(|child| {
                            valid(v, child).is_some_and(|s| e.upstream.contains(&s.evidence_id))
                        })
            })
            && c.review.as_ref().is_some_and(|r| {
                r.decision == "pass"
                    && r.independent
                    && !r.legacy
                    && r.blocker.is_none()
                    && covers(v, r)
            })
    });
    grouped
        .into_iter()
        .map(|(name, cells)| {
            let stamps = cells
                .iter()
                .filter_map(|c| valid(v, c).map(|e| &e.evidence_id))
                .collect::<Vec<_>>();
            let complete = stamps.len() == cells.len();
            let state = if complete && integrated {
                "integrated"
            } else if complete {
                "delivered"
            } else if cells.iter().any(|c| {
                matches!(
                    c.state.as_str(),
                    "rejected" | "failed" | "checkpoint" | "unverified"
                )
            }) {
                "blocked"
            } else if cells.iter().any(|c| paused(v, &c.task)) {
                "paused"
            } else if cells.iter().any(|c| c.state == "busy") {
                "working"
            } else if v.terminal() {
                "stopped"
            } else {
                "pending"
            };
            Status {
                owner: cells
                    .iter()
                    .find(|c| c.task.module.as_ref().is_some_and(|m| m.owner))
                    .map(|c| c.task.model)
                    .unwrap_or_default(),
                task_ids: cells.iter().map(|c| c.task.task_id.clone()).collect(),
                version: complete.then(|| {
                    evidence::digest(
                        serde_json::to_vec(&(&v.id, &v.spec_version, name, &stamps)).unwrap(),
                    )
                }),
                name: name.into(),
                completed: stamps.len(),
                state: state.into(),
            }
        })
        .collect()
}

pub fn paused(v: &View, t: &Task) -> bool {
    v.paused_tasks.contains(&t.task_id)
        || t.module
            .as_ref()
            .is_some_and(|m| v.paused_modules.contains(&m.name))
}
pub fn check_holds(v: &View, tasks: &[Task]) -> Res<()> {
    if v.paused_modules
        .iter()
        .any(|name| !tasks.iter().any(|t| t.enabled && group(t) == Some(name)))
        || v.paused_tasks.iter().any(|id| {
            !tasks
                .iter()
                .any(|t| t.enabled && &t.task_id == id && t.module.is_some())
        })
    {
        return Err("计划已更换暂停目标，请先解除原任务的暂停再批准。".into());
    }
    Ok(())
}

fn hold(
    v: &mut View,
    version: u32,
    snapshot_id: &str,
    kind: &str,
    key: &str,
    pause: bool,
) -> Res<()> {
    if v.version != version
        || snapshot_id != v.snapshot_id
        || !matches!(
            v.status.as_str(),
            "working" | "paused" | "plan" | "implementationApproval" | "testApproval" | "needsAction"
        )
    {
        return Err("执行状态或版本变化，请刷新后再操作模块。".into());
    }
    let target = v
        .cells
        .iter()
        .find(|c| {
            c.task.enabled
                && c.task.module.is_some()
                && match kind {
                    "module" => group(&c.task) == Some(key),
                    "task" => c.task.task_id == key,
                    _ => false,
                }
        })
        .ok_or("找不到已批准的模块或子任务")?;
    let label = if kind == "module" {
        format!("模块「{key}」")
    } else {
        format!("子任务「{}」", target.task.title)
    };
    let list = if kind == "module" {
        &mut v.paused_modules
    } else {
        &mut v.paused_tasks
    };
    if pause == list.iter().any(|id| id == key) {
        return Ok(());
    }
    if pause {
        list.push(key.into());
    } else {
        list.retain(|id| id != key);
    }
    v.version += 1;
    v.event(format!(
        "{label}{}",
        if pause {
            "暂停新派发，已启动的任务可完成当前工作"
        } else {
            "已解除本级暂停"
        }
    ));
    Ok(())
}

#[tauri::command]
pub async fn flow_scope(
    id: String,
    version: u32,
    snapshot_id: String,
    kind: String,
    key: String,
    paused: bool,
) -> Res<View> {
    let run = super::find(&id)?;
    if !run.spec.module_mode || run.append_busy.load(std::sync::atomic::Ordering::Acquire) {
        return Err("当前计划没有启用分组或主控正在处理追加消息。".into());
    }
    hold(
        &mut run.view.lock().unwrap(),
        version,
        &snapshot_id,
        &kind,
        &key,
        paused,
    )?;
    Ok(run.snapshot())
}

#[cfg(test)]
mod tests {
    use super::super::{
        plan,
        tests::{spec, task},
        Run,
    };
    use super::*;

    fn jobs() -> Vec<Task> {
        let mut items = vec![
            task(1, 1, &["export/a.txt"]),
            task(1, 1, &["export/b.txt"]),
            task(1, 1, &["index.json"]),
            task(3, 2, &[]),
        ];
        for (i, t) in items.iter_mut().enumerate().take(3) {
            t.module = Some(Assignment {
                name: if i == 2 { "索引" } else { "导出" }.into(),
                owner: i != 0,
            });
        }
        for t in &mut items {
            t.task_id = uuid::Uuid::new_v4().to_string();
        }
        items[3].integration = Some(Integration {
            criterion: "输出清单逐项对应".into(),
            index: Some(IndexCheck {
                path: "index.json".into(),
                export_module: "导出".into(),
            }),
        });
        items
    }

    #[test]
    fn module_owners_and_integration_are_existing_ordered_approved_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = spec(dir.path());
        let mut items = jobs();
        assert!(expand(&s, &mut items).is_err());
        s.module_mode = true;
        expand(&s, &mut items).unwrap();
        expand(&s, &mut items).unwrap();
        assert!(items[0].after.is_empty());
        assert_eq!(items[1].module_after, [1]);
        assert!(items[2].after.is_empty());
        assert_eq!(items[3].module_after, [1, 2, 3]);
        assert_eq!(items.len(), 4);
        for k in 0..9 {
            let mut edited = items.clone();
            match k {
                0 => edited[3].model = 1,
                1 => edited[2].enabled = false,
                2 => edited[0].module.as_mut().unwrap().owner = true,
                3 => edited[2].module.as_mut().unwrap().name = "nested/item".into(),
                4 => edited[3].integration = None,
                5 => {
                    edited[3]
                        .integration
                        .as_mut()
                        .unwrap()
                        .index
                        .as_mut()
                        .unwrap()
                        .path = "outside.json".into()
                }
                6 => edited[3].integration.as_mut().unwrap().criterion.clear(),
                7 => edited[0].writes = vec!["index.json".into()],
                _ => edited.swap(1, 3),
            }
            assert!(expand(&s, &mut edited).is_err(), "bad case {k}");
        }
        assert!(
            serde_json::from_str::<Assignment>(r#"{"name":"x","owner":true,"children":[]}"#)
                .is_err()
        );
        assert!(plan::check_layout(&s, &vec![items[0].clone(); 17]).is_err());
    }

    #[test]
    fn removing_a_group_only_removes_generated_dependencies() {
        let d = tempfile::tempdir().unwrap();
        let mut s = spec(d.path());
        s.module_mode = true;
        let mut tasks = jobs();
        tasks[3].after = vec![2];
        expand(&s, &mut tasks).unwrap();
        assert_eq!(tasks[3].module_after, [1, 3]);
        assert_eq!(tasks[1].module_after, [1]);
        let archived = serde_json::to_string(&tasks[1]).unwrap();
        let restored = serde_json::from_str::<Task>(&archived).unwrap();
        assert!(restored.module_after.is_empty());
        for t in &mut tasks {
            t.module = None;
            t.integration = None;
        }
        expand(&s, &mut tasks).unwrap();
        assert!(tasks.iter().all(|t| t.module_after.is_empty()));
        assert_eq!(tasks[1].dependencies().count(), 0);
        assert_eq!(tasks[3].dependencies().copied().collect::<Vec<_>>(), [2]);
    }

    #[test]
    fn two_pause_levels_are_independent_guarded_and_hold_no_dispatch_permit() {
        let mut v = View {
            version: 3,
            status: "working".into(),
            snapshot_id: "snap".into(),
            cells: jobs().into_iter().map(Cell::from).collect(),
            ..View::default()
        };
        let child = v.cells[0].task.task_id.clone();
        assert!(hold(&mut v, 2, "snap", "task", &child, true).is_err());
        assert!(hold(&mut v, 3, "wrong", "task", &child, true).is_err());
        assert!(hold(&mut v, 3, "snap", "module", "unknown", true).is_err());
        hold(&mut v, 3, "snap", "task", &child, true).unwrap();
        hold(&mut v, 4, "snap", "module", "导出", true).unwrap();
        assert!(paused(&v, &v.cells[1].task));
        assert!(!paused(&v, &v.cells[2].task));
        hold(&mut v, 5, "snap", "module", "导出", false).unwrap();
        assert!(paused(&v, &v.cells[0].task));
        assert!(!paused(&v, &v.cells[1].task));
        assert_eq!((v.calls, v.peak), (0, 0));
        assert!(check_holds(&v, &jobs()).is_err());
        hold(&mut v, 6, "snap", "task", &child, false).unwrap();
        assert!(!paused(&v, &v.cells[0].task));
    }

    #[test]
    fn only_real_module_inputs_enter_the_handoff_and_ticket_even_with_one_shared_member() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = spec(dir.path());
        s.module_mode = true;
        let run = Run::new(s).unwrap();
        let mut tasks = jobs();
        expand(&run.spec, &mut tasks).unwrap();
        let mut v = View {
            cells: tasks.into_iter().map(Cell::from).collect(),
            ..Default::default()
        };
        for i in [0, 1] {
            let c = &mut v.cells[i];
            c.output = format!("EXPORT_RESULT_{i}");
            c.state = "done".into();
            c.evidence = Some(Stamp {
                evidence_id: i.to_string(),
                ..Default::default()
            });
        }
        let key = "same";
        run.remember_agent_turn_at(
            key,
            "成员",
            "assistant",
            "model",
            "EXPORT_PRIVATE",
            1,
            Some("导出"),
        );
        run.remember_agent_turn(key, "成员", "user", "model", "PUBLIC_GUIDANCE");
        let history = run.agent_context_for_request(key, "", Some("索引"));
        assert_eq!(history, "成员（model）：PUBLIC_GUIDANCE");
        assert!(run
            .agent_context_for_request(key, "", Some("导出"))
            .contains("EXPORT_PRIVATE"));
        assert!(run
            .agent_context_for_request(key, "", None)
            .contains("EXPORT_PRIVATE"));
        let w = run.work.lock().unwrap();
        let check = |v: &View, index| {
            let stamp = evidence::ticket(&run.spec, v, &w, index).unwrap();
            let prompt =
                super::super::worker::context(&run.spec, &v.cells[index].task, &w, v, "").unwrap().text;
            (stamp.upstream, prompt)
        };
        let (ids, prompt) = check(&v, 2);
        assert!(ids.is_empty() && !prompt.contains("EXPORT_RESULT"));
        v.cells[2].task.after = vec![2];
        let (ids, prompt) = check(&v, 2);
        assert_eq!(ids, ["0", "1"]);
        assert!(prompt.contains("EXPORT_RESULT_0") && prompt.contains("EXPORT_RESULT_1"));
        v.cells[2].task.after.clear();
        assert_eq!(check(&v, 3).0, ["0", "1"]);
    }

    #[test]
    fn host_checks_index_against_actual_outputs_without_following_index_paths() {
        let d = tempfile::tempdir().unwrap();
        let mut s = spec(d.path());
        s.module_mode = true;
        let run = Run::new(s).unwrap();
        let mut v = View {
            stage: 3,
            cells: jobs().into_iter().map(Cell::from).collect(),
            ..View::default()
        };
        for c in &mut v.cells {
            c.attempt = 1;
        }
        let mut w = run.work.lock().unwrap();
        for p in ["export/a.txt", "export/b.txt"] {
            w.base.insert(p.into(), Some(b"data".to_vec()));
        }
        let task = &v.cells[3].task;
        for data in [
            r#"["export/a.txt"]"#,
            r#"["export/a.txt","export/b.txt","../secret"]"#,
            r#"["export/a.txt","export/b.txt","export/a.txt"]"#,
            "bad",
        ] {
            w.base
                .insert("index.json".into(), Some(data.as_bytes().to_vec()));
            let defect = mismatch(&v, &w, task).unwrap();
            assert_eq!(defect.kind, FailureKind::Defect);
            assert_eq!(defect.tasks, [v.cells[2].task.task_id.clone()]);
            assert_eq!(defect.paths, ["index.json"]);
            assert!(!defect.detail.contains("secret"));
        }
        w.base.insert(
            "index.json".into(),
            Some(br#"["export/b.txt","export/a.txt"]"#.to_vec()),
        );
        assert!(mismatch(&v, &w, task).is_none());
    }

    #[test]
    fn a_reopened_delivery_freezes_only_its_module_and_the_combination() {
        let mut v = View {
            status: "preview".into(),
            id: "run".into(),
            spec_version: "approval".into(),
            snapshot_id: "snap".into(),
            cells: jobs().into_iter().map(Cell::from).collect(),
            ..View::default()
        };
        for (i, c) in v.cells.iter_mut().enumerate() {
            c.state = "done".into();
            c.attempt = 1;
            c.evidence = Some(Stamp {
                evidence_id: i.to_string(),
                task_id: c.task.task_id.clone(),
                attempt: 1,
                run_id: v.id.clone(),
                spec_version: v.spec_version.clone(),
                snapshot_id: v.snapshot_id.clone(),
                accepted: true,
                ..Default::default()
            });
        }
        let ids = vec!["0".into(), "1".into(), "2".into()];
        v.cells[3].evidence.as_mut().unwrap().upstream = ids.clone();
        v.cells[3].review = Some(ReviewReport {
            decision: "pass".into(),
            independent: true,
            evidence_refs: ids,
            ..Default::default()
        });
        let original = status(&v);
        assert!(original.iter().all(Status::integrated));
        let version = |items: Vec<Status>, name: &str| {
            items.into_iter().find(|m| m.name == name).unwrap().version
        };
        let export = version(original, "导出");
        v.cells[2].state = "pending".into();
        assert!(status(&v).iter().all(|m| !m.integrated()));
        assert_eq!(version(status(&v), "索引"), None);
        assert_eq!(version(status(&v), "导出"), export);
        v.cells[2].state = "done".into();
        v.cells[2].evidence.as_mut().unwrap().evidence_id = "replacement".into();
        assert!(!covers(&v, v.cells[3].review.as_ref().unwrap()));
        assert!(status(&v).iter().all(|m| !m.integrated()));
    }
}
