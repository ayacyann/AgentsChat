use crate::routes::Route;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub type Res<T> = Result<T, String>;

pub const DEFAULT_AGENT_RESPONSE_LIMIT: usize = 5_000;
pub const MIN_AGENT_RESPONSE_LIMIT: usize = 256;
pub const MAX_AGENT_RESPONSE_LIMIT: usize = 64 * 1024;
pub const MIN_PROJECT_CONCURRENCY: usize = 1;
pub const MAX_PROJECT_CONCURRENCY: usize = 16;

// Keep ordinary command errors as strings. For a blocked file the UI needs a
// path and a location to find the affected tasks, never any part of the line.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ActionError {
    Message(String),
    // The reviewed scope grew. Return the revised plan to the UI without
    // starting a worker or treating this as a generic IPC failure.
    Revised(String),
    External {
        #[serde(rename = "externalScope")]
        scope: Box<super::external::Scope>,
    },
    FileAccess {
        #[serde(rename = "fileAccess")]
        files: Vec<super::workspace::ReadRequest>,
    },
    Blocked {
        #[serde(rename = "blockedFile")]
        path: String,
        line: usize,
        reason: &'static str,
    },
}
impl From<String> for ActionError {
    fn from(value: String) -> Self {
        Self::Message(value)
    }
}
impl From<&str> for ActionError {
    fn from(value: &str) -> Self {
        Self::Message(value.into())
    }
}
impl ActionError {
    pub fn into_message(self) -> String {
        match self {
            Self::Message(s) | Self::Revised(s) => s,
            Self::External { .. } => "请先核准本轮的外部文件和本机命令".into(),
            Self::FileAccess { files } => format!(
                "请恢复原计划，批准时处理文件读取范围 · {}",
                files.first().map_or("", |file| file.path.as_str())
            ),
            Self::Blocked { path, line, reason } => {
                format!("{path} 第 {line} 行 · {reason}，已停止读取")
            }
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord, Default)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    Deny,
    #[default]
    Read,
    Write,
    Full,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Analysis,
    Build,
    Slides,
    Test,
    Review,
    Summary,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DeliveryMode {
    Auto,
    Analysis,
    Implement,
    AnalyzeThenImplement,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Rule {
    pub path: String,
    pub access: Access,
}
#[derive(Clone, Deserialize)]
pub struct Member {
    #[serde(default)]
    pub rate: Option<super::accounting::Rate>,
    pub route: Route,
    pub label: String,
    pub skill: String,
    #[serde(default)]
    pub group: String,
    pub access: Access,
    #[serde(default)]
    pub priority: u8,
    /// Maximum public reply length in Unicode characters. This is a character
    /// limit, independent of provider token accounting.
    #[serde(default = "default_agent_response_limit", rename = "responseLimit", alias = "response_limit")]
    pub response_limit: usize,
    /// Optional reasoning choice selected for a supported native runtime.
    #[serde(default)]
    pub reasoning: Option<String>,
}

fn default_agent_response_limit() -> usize {
    DEFAULT_AGENT_RESPONSE_LIMIT
}
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OrderMode {
    Specialty,
    Serial,
    #[default]
    Parallel,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Stage {
    pub title: String,
    pub kind: Kind,
    #[serde(default)]
    pub instruction: String,
    pub access: Access,
    #[serde(default)]
    pub pinned: usize,
    #[serde(default)]
    pub parallel: bool,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    #[serde(default)]
    pub detect_entry: bool,
    /// Missing on archived runs. Keep their original contract and evidence identity.
    #[serde(default)]
    pub delivery_mode: Option<DeliveryMode>,
    #[serde(default)]
    pub report_source_id: String,
    /// Public reference material, never part of the goal, approvals or execution history.
    #[serde(default)]
    pub report_text: String,
    #[serde(default)]
    pub module_mode: bool,
    #[serde(default)]
    pub brief: super::brief::Selection,
    #[serde(skip)]
    pub brief_text: String,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub room_id: String,
    pub goal: String,
    pub root: String,
    pub title: String,
    pub members: Vec<Member>,
    pub main: usize,
    pub stages: Vec<Stage>,
    pub rules: Vec<Rule>,
    pub permission: Access,
    #[serde(default = "default_project_concurrency")]
    pub parallel: usize,
    #[serde(default)]
    pub order_mode: OrderMode,
    #[serde(default = "default_project_concurrency")]
    pub account_limit: usize,
    /// Opt-in estimate for one model input. Missing on legacy projects.
    #[serde(default)]
    pub context_token_limit: Option<u32>,
    pub test: String,
    #[serde(default)]
    pub repair: bool,
    /// Automatic business repair batches, independent of format corrections.
    #[serde(default = "default_max_rollback")]
    pub max_rollback: usize,
    #[serde(default)]
    pub report_on_failure: bool,
    #[serde(default)]
    pub agent_context: HashMap<String, Vec<ConversationTurn>>,
}
impl Spec {
    pub fn member(&self, id: usize) -> Res<&Member> {
        self.members
            .get(id.wrapping_sub(1))
            .ok_or_else(|| "模型序号不在已授权池中".into())
    }
    pub fn stage(&self, id: usize) -> Res<&Stage> {
        self.stages
            .get(id.wrapping_sub(1))
            .ok_or_else(|| "阶段序号不在工作流中".into())
    }
    pub fn permitted(&self, t: &Task) -> Res<Access> {
        let cap = self
            .permission
            .min(self.member(t.model)?.access)
            .min(self.stage(t.stage)?.access);
        Ok(t.access.map_or(cap, |task| cap.min(task)))
    }
    pub fn validate(&mut self) -> Res<()> {
        self.validate_snapshot()?;
        super::deliverable::check_planning(self)
    }
    pub(super) fn validate_snapshot(&mut self) -> Res<()> {
        if self.goal.trim().is_empty()
            || self.goal.chars().count() > 4000
            || self.title.trim().is_empty()
            || self.title.chars().count() > 60
        {
            return Err("请填写工作流名称和不超过 4000 字的任务目标".into());
        }
        if self.context_token_limit == Some(0) {
            return Err("输入上下文 Token 上限须为正整数，留空可由客户端管理".into());
        }
        if !(1..=12).contains(&self.members.len())
            || !(1..=10).contains(&self.stages.len())
            || !(MIN_PROJECT_CONCURRENCY..=MAX_PROJECT_CONCURRENCY).contains(&self.parallel)
            || !(MIN_PROJECT_CONCURRENCY..=MAX_PROJECT_CONCURRENCY).contains(&self.account_limit)
            || self.max_rollback > 8
            || self.rules.len() > 48
            || self.permission == Access::Deny
        {
            return Err("请检查模型池、阶段数、权限和并发上限".into());
        }
        if self.members.iter().any(|member| {
            !(MIN_AGENT_RESPONSE_LIMIT..=MAX_AGENT_RESPONSE_LIMIT).contains(&member.response_limit)
        }) {
            return Err(format!(
                "Agent 答复字符上限必须在 {} 到 {} 之间",
                MIN_AGENT_RESPONSE_LIMIT, MAX_AGENT_RESPONSE_LIMIT
            ));
        }
        if self.main != 1 {
            return Err("主控必须是项目模型池的第一位，请重新选择主控".into());
        }
        self.member(self.main)?;
        let mut members = std::collections::HashSet::new();
        for m in &self.members {
            let mut route = m.route.clone();
            route.reasoning = m.reasoning.clone();
            route.verify()?;
            if m.label.trim().is_empty()
                || m.label.chars().count() > 100
                || m.skill.chars().count() > 240
                || m.group.chars().count() > 32
                || m.priority > 5
                || m.access == Access::Deny
                || !members.insert(&m.route.id)
            {
                return Err("模型池包含无效或重复通道".into());
            }
        }
        // Only a diagnostic workflow may continue past failed test evidence.
        // A caller must never be able to use this flag to reach a write or apply step.
        if self.report_on_failure
            && (!self.stages.last().is_some_and(|s| s.kind == Kind::Summary)
                || self.stages.iter().filter(|s| s.kind == Kind::Test).count() != 1
                || self
                    .stages
                    .iter()
                    .any(|s| !matches!(s.kind, Kind::Analysis | Kind::Test | Kind::Summary)))
        {
            return Err("失败后汇总只适用于一次测试、只读分析并由主控总结的工作流".into());
        }
        for member in &mut self.members {
            member.access = member.access.min(self.permission);
        }
        for r in &mut self.rules {
            r.path = super::workspace::relative(r.path.trim_end_matches(['/', '\\']))?;
        }
        for stage in &self.stages {
            if stage.title.trim().is_empty()
                || stage.title.chars().count() > 48
                || stage.instruction.chars().count() > 700
                || stage.access == Access::Deny
            {
                return Err("请检查阶段名称、说明和权限".into());
            }
            if stage.pinned > 0 {
                self.member(stage.pinned)?;
            }
            if stage.kind == Kind::Summary && stage.pinned != 0 && stage.pinned != self.main {
                return Err("汇总阶段应由当前主控负责".into());
            }
            if stage.kind == Kind::Slides
                && (self.permission.min(stage.access) < Access::Write
                    || !self.members.iter().enumerate().any(|(i, m)| {
                        m.access >= Access::Write && (stage.pinned == 0 || stage.pinned == i + 1)
                    }))
            {
                return Err("PPT 导出需要项目、阶段和制作成员均允许写入".into());
            }
            if stage.kind == Kind::Test
                && self.test != "static"
                && (self.permission.min(stage.access) != Access::Full
                    || !self.members.iter().enumerate().any(|(n, m)| {
                        m.access == Access::Full && (stage.pinned == 0 || stage.pinned == n + 1)
                    }))
            {
                return Err(
                    "运行项目测试需要项目、测试阶段及测试成员均为完全权限，也可改用静态检查。"
                        .into(),
                );
            }
        }
        if super::checks::command_label(&self.test).is_none() {
            return Err("不支持此测试类型".into());
        }
        super::deliverable::validate_spec(self)
    }
}
fn default_max_rollback() -> usize {
    2
}
fn default_project_concurrency() -> usize {
    2
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Counterexample {
    pub input: String,
    pub expected: String,
    pub source: String,
    pub case_name: String,
    pub required: bool,
}
#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ReviewReport {
    pub decision: String,
    pub task_ids: Vec<String>,
    /// Only the host may record a local correction. Never accepted from a model.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub original_task_ids: Vec<String>,
    pub paths: Vec<String>,
    pub repro: String,
    pub evidence_refs: Vec<String>,
    pub unverified: Vec<String>,
    /// A pre-approval fact verified locally, kept verbatim for the audit trail.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pending_application: Vec<String>,
    pub independent: bool,
    pub correlated: bool,
    pub legacy: bool,
    pub blocker: Option<FailureKind>,
    /// Set by the host when the reviewer can repair a malformed citation.
    #[serde(skip)]
    pub retry_reference: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contribution {
    pub path: String,
    pub member: usize,
    pub actor: String,
    pub task_id: String,
    pub evidence_id: String,
    pub snapshot_id: String,
    pub current: bool,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct Task {
    /// Derived only from current membership. Never turn these into permanent
    /// user-specified edges on an edit, repair or restoration.
    #[serde(default, skip_deserializing, rename = "moduleAfter", skip_serializing_if = "Vec::is_empty")]
    pub module_after: Vec<usize>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub module: Option<super::modules::Assignment>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub integration: Option<super::modules::Integration>,
    #[serde(default, rename = "independentRequired")]
    pub independent_required: bool,
    #[serde(default)]
    pub criteria: Vec<Counterexample>,
    #[serde(default, rename = "highRisk")]
    pub high_risk: bool,
    #[serde(default, rename = "taskId")]
    pub task_id: String,
    pub stage: usize,
    pub model: usize,
    /// Optional per-task permission cap selected while reviewing the plan.
    /// Older saved plans omit this field and continue to use the stage cap.
    #[serde(default)]
    pub access: Option<Access>,
    /// A plan can be approved with a task temporarily disabled. This lets the
    /// user run only a subset of the proposed members without deleting the
    /// task from the conversation history.
    #[serde(default = "default_task_enabled")]
    pub enabled: bool,
    pub title: String,
    pub goal: String,
    pub why: String,
    pub accept: String,
    #[serde(default)]
    pub reads: Vec<String>,
    #[serde(default)]
    pub writes: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub commands: Vec<super::local_command::Request>,
    #[serde(default)]
    pub after: Vec<usize>,
}
impl Task {
    pub fn dependencies(&self) -> impl Iterator<Item = &usize> {
        self.after.iter().chain(&self.module_after)
    }
}
fn default_task_enabled() -> bool {
    true
}
#[derive(Deserialize)]
pub struct Plan {
    pub tasks: Vec<Task>,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    #[serde(flatten)]
    pub task: Task,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub command_results: Vec<super::local_command::Receipt>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub external_reads: Vec<super::external::Observation>,
    pub state: String,
    pub note: String,
    pub started: u64,
    pub ended: u64,
    pub attempt: usize,
    #[serde(default)]
    pub repairs: usize,
    #[serde(default)]
    pub corrections: usize,
    #[serde(default)]
    pub checkpoints: usize,
    #[serde(skip)]
    pub checkpoint_feedback: String,
    #[serde(skip)]
    pub suggested_member: Option<usize>,
    // Native plan approval only. Preserve the original member through any
    // later repair or reviewer reassignment, including read-only tasks.
    #[serde(skip)]
    pub(super) approved_member: Option<usize>,
    #[serde(skip)]
    pub repairing: bool,
    #[serde(skip)]
    pub(super) extraction: Option<super::context::VerifiedExtraction>,
    #[serde(default)]
    pub review: Option<ReviewReport>,
    pub actual: String,
    pub output: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gaps: Vec<String>,
    #[serde(default)]
    pub responses: Vec<AgentResponse>,
    #[serde(default)]
    pub evidence: Option<Stamp>,
}
impl From<Task> for Cell {
    fn from(mut task: Task) -> Self {
        if uuid::Uuid::parse_str(&task.task_id).is_err() {
            task.task_id = uuid::Uuid::new_v4().to_string();
        }
        let state = if task.enabled { "pending" } else { "skipped" };
        Self {
            task,
            state: state.into(),
            ..Default::default()
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentResponse {
    #[serde(default)]
    pub evidence: Option<Stamp>,
    pub time: u64,
    pub attempt: usize,
    pub model: String,
    /// `runtime` contains safe execution updates. `reply` is the public
    /// answer/delivery returned by the agent. Hidden chain-of-thought is never
    /// stored here.
    pub kind: String,
    pub text: String,
    #[serde(default)]
    pub accepted: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTurn {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub image_ids: Vec<String>,
    // Only scopes private trial history while two modules of this run are
    // active. Persisted room history stays complete and cannot inject a scope.
    #[serde(skip)]
    pub run_module: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub message_id: String,
    pub time: u64,
    pub role: String,
    pub text: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub agent: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct AppendMessage {
    pub run_id: String,
    pub sent_at: u64,
    pub retry_of: Option<String>,
    pub guidance: String,
    #[serde(skip_serializing_if="String::is_empty")]
    pub execution: String,
    #[serde(skip_serializing_if="String::is_empty")]
    pub notice: String,
    pub incremental: bool,
    pub successor: Option<String>,
    pub needs_plan: bool,
    // Only set for a local rejection before the image prompt was written.
    pub image_not_sent: bool,
    pub id: String,
    pub time: u64,
    pub updated: u64,
    pub status: String,
    pub version: u32,
    #[serde(default)]
    pub error: String,
}
#[derive(Clone, Serialize)]
pub struct Change {
    pub path: String,
    pub nature: &'static str,
    pub bytes: usize,
    pub author: usize,
    pub binary: bool,
}
/// Identities only. Snapshots and public history never contain source bytes.
#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Stamp {
    pub evidence_id: String,
    pub run_id: String,
    pub task_id: String,
    pub attempt: usize,
    pub actor: String,
    pub spec_version: String,
    pub snapshot_id: String,
    pub input_id: String,
    /// Ordered by the approved read list. Diagnostic only, never authority
    /// for reusing a result. Omit on old receipts to preserve their signatures.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub read_fingerprints: Vec<String>,
    pub upstream: Vec<String>,
    pub proof_id: String,
    pub accepted: bool,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub skipped: bool,
    #[serde(default)]
    pub evidence: Stamp,
    #[serde(default)]
    pub material_id: String,
    #[serde(default)]
    pub file_count: usize,
    #[serde(default)]
    pub environment: String,
    #[serde(default)]
    pub current: bool,
    #[serde(default)]
    pub failure: Option<FailureKind>,
    #[serde(default)]
    pub failed_path: Option<String>,
    #[serde(default)]
    pub cases: Vec<String>,
    #[serde(default)]
    pub verified_cases: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failed_cases: Vec<String>,
    pub stage: usize,
    pub attempt: usize,
    pub command: String,
    pub ok: bool,
    pub text: String,
    pub elapsed: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Entry {
    pub time: u64,
    pub text: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreconditionEvidence {
    pub task: usize,
    pub path: String,
    pub operation: String,
    pub status: String,
    pub evidence: String,
    pub checked: u64,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FailureKind {
    Defect, TestEvidence, Clarify, Technical, Protocol, Permission, Handoff,
    Unknown, Cancelled, IndependentReview, Counterexample,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub kind: FailureKind,
    pub stage: usize,
    pub tasks: Vec<String>,
    pub paths: Vec<String>,
    pub evidence_id: String,
    pub snapshot_id: String,
    pub detail: String,
    pub owner: String,
    pub next: String,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct View {
    #[serde(default, skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub entry_paths: Vec<String>,
    /// Counts for plan review use only the visible index. No pre-approval file probes.
    #[serde(default, skip_deserializing, skip_serializing_if = "HashMap::is_empty")]
    pub planned_targets: HashMap<String, String>,
    #[serde(default,skip_deserializing)]
    pub modules: Vec<super::modules::Status>,
    #[serde(default,skip_deserializing)]
    pub paused_modules: Vec<String>,
    #[serde(default,skip_deserializing)]
    pub paused_tasks: Vec<String>,
    #[serde(default)]
    pub failures: Vec<Failure>,
    #[serde(default)]
    pub contributions: Vec<Contribution>,
    #[serde(default)]
    pub resolved: Vec<Failure>,
    #[serde(default)]
    pub resolution_actions: Vec<String>,
    /// Host proposal for the next manual continuation. A saved transcript
    /// cannot choose an assignee or extend the request allowance.
    #[serde(default, skip_deserializing, skip_serializing_if = "HashMap::is_empty")]
    pub resume_models: HashMap<String, usize>,
    #[serde(skip)]
    pub auto_batch: bool,
    #[serde(skip)]
    pub repair_feedback: String,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub room_id: String,
    #[serde(default)]
    pub source_run_id: String,
    #[serde(default)]
    pub reusable_task_ids: Vec<String>,
    #[serde(default, skip_deserializing, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub rerun_reasons: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub spec_version: String,
    #[serde(default)]
    pub snapshot_id: String,
    #[serde(default)]
    pub blockers: Vec<String>,
    #[serde(default)]
    pub accepted_snapshot: String,
    #[serde(default)]
    pub files_applied: bool,
    // Only the running host can offer a candidate or record a user decision.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub delivery_options: Option<super::settlement::Options>,
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub deferred_delivery: Option<super::settlement::Decision>,
    pub id: String,
    pub status: String,
    pub message: String,
    pub cells: Vec<Cell>,
    pub events: Vec<Entry>,
    #[serde(default)]
    pub preconditions: Vec<PreconditionEvidence>,
    #[serde(default, skip_deserializing)]
    pub changes: Vec<Change>,
    pub tests: Vec<Proof>,
    pub after_test: Vec<String>,
    pub started: u64,
    pub ended: u64,
    /// Wall-clock timestamps stay available for history. Only time in an
    /// executing phase contributes to the visible duration.
    #[serde(default)]
    pub elapsed_ms: u64,
    #[serde(default)]
    pub active_since: u64,
    pub stage: usize,
    pub peak: usize,
    pub calls: usize,
    /// Explicitly approved ceiling, including previous attempts. Old runs use the default.
    #[serde(default, skip_deserializing)]
    pub call_limit: usize,
    /// Outstanding reservations belong to live workers only.
    #[serde(skip)]
    pub reserved_calls: usize,
    #[serde(default)]
    pub usage: Vec<super::accounting::Call>,
    /// Current run only. Saved views never re-authorize a request on restore.
    #[serde(default, skip_deserializing, skip_serializing_if = "HashMap::is_empty")]
    pub reasoning_overrides: HashMap<String, Option<String>>,
    #[serde(default)]
    pub checkpoint_calls: usize,
    pub version: u32,
    // A selected test recipe is scoped to this native plan. Restoring a
    // saved checklist always starts with the current project settings.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub case_test: Option<String>,
    #[serde(default, skip_deserializing)]
    pub acceptance_revision: u32,
    pub round: usize,
    #[serde(default)]
    pub rollback_count: usize,
    #[serde(default = "default_max_rollback")]
    pub max_rollback: usize,
    #[serde(default)]
    pub main_takeover: bool,
    /// One correction per affected task during lead completion, not another rollback loop.
    #[serde(skip)]
    pub lead_corrections: std::collections::BTreeSet<String>,
    /// Candidate files may be materialized for local inspection before the
    /// final acceptance. This flag is informational and never replaces the
    /// acceptance transition.
    #[serde(default)]
    pub preview_written: bool,
    // These grants belong to the active native run. A saved view cannot
    // authorize implementation, live writes or a held candidate on restart.
    #[serde(skip)]
    pub implementation: Option<super::implementation::Approval>,
    #[serde(default, skip_deserializing)]
    pub write_during_run: bool,
    #[serde(default, skip_deserializing)]
    pub can_write_held: bool,
    pub file_count: usize,
    pub summary: String,
    #[serde(default)]
    pub conversation: Vec<ConversationTurn>,
    #[serde(default)]
    pub agent_context: HashMap<String, Vec<ConversationTurn>>,
    #[serde(default)]
    pub append_messages: Vec<AppendMessage>,
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn clip(text: &str, limit: usize) -> String {
    let mut c = text.chars();
    let mut result: String = c.by_ref().take(limit).collect();
    if c.next().is_some() {
        result.push_str("…（已截断）")
    }
    result
}
impl View {
    pub fn event(&mut self, text: impl Into<String>) {
        if self.events.len() >= 150 {
            self.events.remove(0);
        }
        self.events.push(Entry {
            time: now(),
            text: text.into(),
        })
    }
    pub(super) fn transition_clock(&mut self, status: &str, time: u64) {
        if self.active_since != 0 {
            self.elapsed_ms = self.elapsed_ms.saturating_add(time.saturating_sub(self.active_since));
        }
        self.active_since = if matches!(status, "planning" | "working" | "applying") {
            time
        } else {
            0
        };
    }
    pub fn set(&mut self, status: &str, msg: impl Into<String>) {
        let msg = msg.into();
        self.transition_clock(status, now());
        self.status = status.into();
        self.message = msg.clone();
        self.version += 1;
        self.event(msg);
        if self.terminal() {
            self.ended = now();
        }
    }
    pub fn terminal(&self) -> bool {
        matches!(
            self.status.as_str(),
            "failed" | "partial" | "cancelled" | "done" | "saved" | "interrupted"
        )
    }
}
