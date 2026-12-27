use super::{
    limits,
    types::*,
    workspace::{self, Workspace},
};
use serde::de::DeserializeOwned;
use serde_json::json;
use std::collections::{HashMap, HashSet};

const SKILL: &str = include_str!("../../../skills/agentschat-planner/SKILL.md");

/// Detect an explicit user boundary for a text-only task. This is deliberately
/// narrow and requires all three prohibitions, so ordinary requests such as
/// "不要读取密钥文件" continue through the normal scope checks.
pub fn forbids_file_io(goal: &str) -> bool {
    let text = goal
        .replace(['\r', '\n', '，', '。', '、', '：'], "")
        .to_ascii_lowercase();
    let files = ["禁止读取", "不得读取", "不读取", "不读"].iter().any(|m| text.contains(m))
        && (text.contains("文件") || text.contains("任何"));
    let commands = (["禁止执行", "不得执行", "不执行"].iter().any(|m| text.contains(m))
        || (files && text.contains("执行命令")))
        && (text.contains("命令") || text.contains("代码"));
    let network = ["禁止联网", "不得联网", "不联网", "不使用网络"].iter().any(|m| text.contains(m))
        || (files && text.contains("联网"));
    files && commands && network
}

pub fn prompt(spec: &Spec, work: &Workspace) -> String {
    let mut accounts = Vec::new();
    let groups = super::order::groups(spec);
    let pool=spec.members.iter().enumerate().map(|(i,m)|{
        let account=limits::account(&m.route);
        if !accounts.contains(&account){accounts.push(account.clone());}
        json!({"model":i+1,"name":m.label,"id":m.route.model,"client":m.route.engine,"account":accounts.iter().position(|k|k==&account).unwrap()+1,
            "access":m.access.min(spec.permission),"skill":m.skill,"priority":m.priority, "orderGroup":groups[i], "responseLimit":m.response_limit})
    }).collect::<Vec<_>>();
    let stages=spec.stages.iter().enumerate().map(|(i,st)|{
        json!({"stage":i+1,"title":st.title,"kind":st.kind,"instruction":st.instruction,"parallel":st.parallel,
            "access":st.access.min(spec.permission),"pinned":if st.kind==Kind::Summary{spec.main}else{st.pinned}})
    }).collect::<Vec<_>>();
    // A blocked module should not be exposed even by the rule listing.
    // Regardless of what the planner sees, validate all requested paths locally.
    let rules = spec
        .rules
        .iter()
        .filter(|rule| workspace::access(&spec.rules, &rule.path) != Access::Deny)
        .collect::<Vec<_>>();
    let info = json!({"goal":spec.goal,"title":spec.title,"reportOnFailure":spec.report_on_failure,"lead":spec.main,"maxParallel":spec.parallel,"perAccount":spec.account_limit,
        "orderMode":spec.order_mode, "projectAccess":spec.permission,"rules":rules,"test":spec.test,"members":pool,"workflow":stages});
    let module_guide = if spec.module_mode && !spec.report_on_failure {
        super::modules::GUIDE
    } else { "" };
    let boundary = if forbids_file_io(&spec.goal) {
        "\n用户明确要求本轮纯文字，不得读取或写入任何文件、执行命令或联网。所有 tasks 的 reads 和 writes 必须为空。若当前工作流要求实际文件或命令测试，必须明确返回无法表示该计划，不能填入默认文件路径。\n"
    } else { "" };
    let prompt=format!("{SKILL}{module_guide}\n本次计划输入如下。pinned 为 0 表示自由选择，否则必须用指定序号。优先级 5 最高。read 只能读，write 可读写，full 还允许运行用户批准的测试。deny 路径不可访问。非静态测试的 test 阶段选 full 模型。parallel 为 false 的阶段只安排一项。build 可以输出文本或文件，只有写文件时才填 writes。slides 阶段必须指定新的单一 .pptx。每项最多写 6 份文件，读 10 份文件。不得虚构未知文件。reportOnFailure 为 true 时检查现有项目，至少将一份相关文件填入 reads，所有 writes 为空。文件按相关性列出，数量较多时仅展示部分。每个 Agent 的 responseLimit 是公开答复的 Unicode 字符上限，不是 token，生成计划时也必须遵守对应主控上限。超过上限或无法完整交付时必须报错，不得截断。{boundary}\n{info}\n文件清单（共 {} 项）\n",work.index.files.len());
    // Keep the bounded, relevance-ranked inventory intact. If the complete
    // planning request no longer fits the provider budget, dispatch rejects
    // it explicitly instead of clipping the file list and letting the model
    // plan against an incomplete constraint set.
    format!("{}{}", prompt, work.index.shortlist(&spec.goal))
}

pub fn parse<T: DeserializeOwned>(raw: &str) -> Res<T> {
    if raw.len() > 1024 * 1024 {
        return Err("单次结构化回复过长".into());
    }
    // Models occasionally wrap the object in a markdown fence or a short
    // preamble.  Do not use `find('{')..rfind('}')` here.  That range makes a
    // second object, a brace in prose, or a brace inside a quoted string part
    // of the candidate and reports a misleading error hundreds of columns
    // later.  Scan one balanced JSON object while respecting strings and
    // escapes, then parse exactly that byte range.
    let (first, end) = json_object_bounds(raw)?;
    let body = raw.get(first..=end).ok_or("JSON 不完整")?;
    if raw[end + 1..].contains('{') {
        return Err("只允许返回一个 JSON 对象，检测到额外对象，请完整重试".into());
    }
    serde_json::from_str(body).map_err(|e| {
        format!(
            "JSON 结构不符合要求，检查第 {} 行第 {} 列，字段完整且类型正确，换行须转义",
            e.line(),
            e.column()
        )
    })
}

fn json_object_bounds(raw: &str) -> Res<(usize, usize)> {
    let first = raw.find('{').ok_or("请仅返回一个合法的 JSON 对象")?;
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, ch) in raw[first..].char_indices() {
        let offset = first + offset;
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth = depth.saturating_add(1),
            '}' => {
                if depth == 0 {
                    return Err("JSON 结束符位置无效，请完整重试".into());
                }
                depth -= 1;
                if depth == 0 {
                    return Ok((first, offset));
                }
            }
            _ => {}
        }
    }
    if in_string {
        Err("JSON 字符串未闭合，换行和引号必须正确转义".into())
    } else {
        Err("缺少 JSON 结束符".into())
    }
}

#[cfg(test)]
mod tests {
    use super::parse;
    use serde_json::Value;

    #[test]
    fn extracts_one_balanced_object_from_fence_and_braces_in_strings() {
        let raw = "说明：请看下面。\n```json\n{\"summary\":\"保留 { 花括号 } 和 \\\"引号\\\"\",\"tasks\":[]}\n```\n";
        let value: Value = parse(raw).unwrap();
        assert_eq!(value["tasks"].as_array().unwrap().len(), 0);
        assert!(value["summary"].as_str().unwrap().contains("花括号"));
    }

    #[test]
    fn rejects_multiple_json_objects_instead_of_merging_them() {
        let error = parse::<Value>(r#"{"tasks":[]} {"tasks":[]}"#).unwrap_err();
        assert!(error.contains("只允许返回一个 JSON 对象"));
    }

    #[test]
    fn reports_unescaped_newline_without_repairing_the_payload() {
        let error = parse::<Value>("{\"tasks\":[{\"title\":\"第一行\n第二行\"}]}" ).unwrap_err();
        assert!(error.contains("JSON 结构") || error.contains("字符串未闭合"));
        assert!(error.contains("换行须转义") || error.contains("字符串未闭合"));
    }
}
// Fields which cannot be corrected in the approval editor must already be
// coherent before presenting a stored plan. A missing input or a changed
// permission, in contrast, can be resolved by editing the proposed scope.
pub(super) fn check_layout(spec: &Spec, tasks: &[Task]) -> Res<()> {
    if !(1..=16).contains(&tasks.len()) {
        return Err("任务总数应为 1 到 16".into());
    }
    let mut counted = vec![0; spec.stages.len()];
    let mut previous = 0;
    for (i, t) in tasks.iter().enumerate() {
        let n = i + 1;
        let stage = spec.stage(t.stage)?;
        spec.member(t.model)?;
        if t.stage < previous {
            return Err("请按工作流的阶段顺序排列 tasks".into());
        }
        previous = t.stage;
        counted[t.stage - 1] += 1;
        if !stage.parallel && counted[t.stage - 1] > 1 {
            return Err(format!("第 {} 阶段只允许一项任务", t.stage));
        }
        if (stage.pinned > 0 && t.model != stage.pinned)
            || (stage.kind == Kind::Summary && t.model != spec.main)
        {
            return Err(format!(
                "任务 {n} 必须使用固定模型 {}",
                if stage.kind == Kind::Summary {
                    spec.main
                } else {
                    stage.pinned
                }
            ));
        }
        if [&t.title, &t.why, &t.accept]
            .iter()
            .any(|v| v.trim().is_empty() || v.chars().count() > 1100)
            || t.title.chars().count() > 100
            || t.after.len() > 16
        {
            return Err(format!(
                "任务 {n} 的标题、目标、理由、验收条件须完整，且文件范围不得超限"
            ));
        }
        if t.after.iter().any(|p| *p == 0 || *p >= n) {
            return Err(format!("任务 {n} 只能依赖更早的任务，不能成环"));
        }
    }
    if let Some(i) = counted.iter().position(|n| *n == 0) {
        return Err(format!(
            "漏掉了第 {} 阶段，请覆盖全部 {} 个阶段",
            i + 1,
            counted.len()
        ));
    }
    Ok(())
}
pub fn validate(spec: &Spec, work: &Workspace, tasks: &mut [Task]) -> Res<()> {
    check_layout(spec, tasks)?;
    if forbids_file_io(&spec.goal) {
        if spec.test != "static" {
            return Err("用户明确禁止执行命令，当前测试方式无法表示纯文字计划".into());
        }
        if tasks.iter().any(|task| !task.reads.is_empty() || !task.writes.is_empty()) {
            return Err("用户明确禁止文件访问，计划包含读取或写入路径，已阻断且未执行".into());
        }
    }
    let mut ids = HashSet::new();
    for task in tasks.iter_mut() {
        if uuid::Uuid::parse_str(&task.task_id).is_err() {
            task.task_id = uuid::Uuid::new_v4().to_string();
        }
        if !ids.insert(task.task_id.clone()) {
            return Err("任务标识重复，请重新确认分工".into());
        }
    }
    let mut created: HashMap<String, (String, usize, bool)> = HashMap::new();
    let mut all_writes = HashSet::new();
    let mut latest: HashMap<String, usize> = HashMap::new();
    // Reads are mutually compatible. A later edit must also wait for earlier
    // readers which could be queued behind a busy model.
    let mut readers: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, t) in tasks.iter_mut().enumerate() {
        let n = i + 1;
        let stage = spec.stage(t.stage)?;
        if t.goal.trim().is_empty()
            || t.goal.chars().count() > 1100
            || t.reads.len() > 10
            || t.writes.len() > 6
        {
            return Err(format!(
                "任务 {n} 请填写 1 到 1100 字的执行要求，最多读取 10 个文件、写入 6 个文件"
            ));
        }
        let cap = spec.permitted(t)?;
        if stage.kind == Kind::Test && spec.test != "static" && cap < Access::Full {
            return Err(format!("测试任务 {n} 需要选择 full 模型"));
        }
        if !t.writes.is_empty()
            && (!matches!(stage.kind, Kind::Build | Kind::Slides) || cap < Access::Write)
        {
            return Err(format!("任务 {n} 无写权限，请调整分工或仅用 reads"));
        }
        if stage.kind == Kind::Slides && t.writes.len() != 1 {
            return Err("slides 需要且仅需要一个新 .pptx".into());
        }
        let mut paths = HashSet::new();
        for (write, files) in [(false, &mut t.reads), (true, &mut t.writes)] {
            for path in files.iter_mut() {
                *path = workspace::relative(path)?;
                let key = path.to_lowercase();
                let access = workspace::access(&spec.rules, path);
                if access == Access::Deny || (write && access < Access::Write) {
                    return Err(format!("模块权限不允许此操作 · {path}"));
                }
                if let Some(real) = work.index.files.get(&key) {
                    *path = real.clone();
                } else if let Some((orig, _producer, producer_enabled)) = created.get(&key) {
                    if !write && !producer_enabled {
                        return Err(format!("文件由未启用的上游任务声明，不能作为读取候选 · {path}"));
                    }
                    *path = orig.clone();
                } else if !write {
                    return Err(format!("文件不存在，不能读取 · {path}"));
                } else {
                    created.insert(key.clone(), (path.clone(), n, t.enabled));
                }
                if let Some(prior) = latest.get(&key) {
                    t.after.push(*prior)
                }
                if write {
                    if !paths.insert(key.clone()) {
                        return Err(format!("任务 {n} 重复声明文件 · {path}"));
                    }
                    if (stage.kind == Kind::Slides) != key.ends_with(".pptx") {
                        return Err("仅 slides 可写 .pptx，不能写其他扩展名".into());
                    }
                    if key.ends_with(".pptx") && latest.contains_key(&key) {
                        return Err("同一份 PPT 只能由一个任务生成".into());
                    }
                    if all_writes.iter().any(|other: &String| {
                        other != &key
                            && (workspace::contains(&key, other)
                                || workspace::contains(other, &key))
                    }) {
                        return Err(format!("输出文件和目录冲突 · {path}"));
                    }
                    all_writes.insert(key.clone());
                    if let Some(before) = readers.remove(&key) {
                        t.after.extend(before.into_iter().filter(|i| *i != n));
                    }
                    latest.insert(key, n);
                } else {
                    readers.entry(key).or_default().push(n);
                }
                workspace::check_path(&work.root, path)?;
            }
        }
        t.after.sort_unstable();
        t.after.dedup();
        t.reads.sort();
        t.reads.dedup();
        t.high_risk = super::review::high_risk(spec,t);
    }
    super::modules::expand(spec,tasks)?;
    if spec.report_on_failure && tasks.iter().all(|t| t.reads.is_empty()) {
        return Err("测试工作流需要在读取清单中列出至少一份已有的源文件或测试文件".into());
    }
    Ok(())
}
pub fn decode(spec: &Spec, work: &Workspace, text: &str) -> Res<Vec<Task>> {
    let mut p = parse::<Plan>(text)?;
    // A planner cannot claim another task's identity.
    for task in &mut p.tasks {
        task.task_id = uuid::Uuid::new_v4().to_string();
    }
    validate(spec, work, &mut p.tasks)?;
    Ok(p.tasks)
}
