import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Trash,
  Crown,
  ShieldCheck,
  Flask,
  Warning,
  Check,
  ArrowsClockwise,
  Copy,
  UsersThree,
} from "@phosphor-icons/react";
import { Portrait } from "../Portrait";
import { describeRoute, modelDisplayKey, type Route, labels } from "../engines";
import { Sheet, mark } from "./Theme";
import { ModelPicker } from "../ModelPicker";
import { MemberGrip } from "./OrderGrip";
import { RateFields } from "./UsagePanel";
import {
  DEFAULT_REASONING,
  clearReasoningMetaCache,
  loadReasoningMeta,
  reasoningChoices,
  reasoningHint,
  reasoningLabel,
  reasoningMetaFor,
  reasoningRuntime,
  reasoningValue,
  type ReasoningMeta,
} from "./reasoning";
import {
  type Config,
  type Flow,
  type Access,
  type Stage,
  type Kind,
  type Rule,
  member,
  checks,
  commands,
  levels,
  kinds,
  stage,
  owner,
  checkSettings,
  isDiagnostic,
  orderModes,
  reorderMembers,
  withoutMember,
  DEFAULT_AGENT_RESPONSE_LIMIT,
  normalizeAgentResponseLimit,
  parseAgentResponseLimitDraft,
  MIN_PROJECT_CONCURRENCY,
  MAX_PROJECT_CONCURRENCY,
} from "./schema";

export function Level({
  label,
  value,
  change,
  deny = false,
  disabled = false,
}: {
  label: string;
  value: Rule["access"];
  change: (v: any) => void;
  deny?: boolean;
  disabled?: boolean;
}) {
  return (
    <select
      disabled={disabled}
      aria-label={label}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      {deny && <option value="deny">禁止访问</option>}
      {Object.entries(levels).map(([k, v]) => (
        <option value={k} key={k}>
          {v}
        </option>
      ))}
    </select>
  );
}
export function FlowEditor({
  flow,
  custom,
  save,
  remove,
  close,
}: {
  flow: Flow;
  custom: boolean;
  save: (next: Flow) => void;
  remove: () => void;
  close: () => void;
}) {
  const [draft, set] = useState<Flow>(() =>
    custom
      ? structuredClone(flow)
      : {
          ...structuredClone(flow),
          id: crypto.randomUUID(),
          title: flow.title + " · 自定义",
        },
  );
  const [removeConfirmation, setRemoveConfirmation] = useState(false);
  const stages = draft.stages;
  const change = (i: number, v: Partial<Stage>) =>
    set({
      ...draft,
      stages: stages.map((s, n) => (i === n ? { ...s, ...v } : s)),
    });
  const move = (index: number, by: number) => {
    const copy = [...stages];
    [copy[index + by], copy[index]] = [copy[index], copy[index + by]];
    set({ ...draft, stages: copy });
  };
  const valid =
    !!draft.title.trim() &&
    stages.length > 0 &&
    stages.every((s) => s.title.trim());
  return <>
    <Sheet
      title={custom ? "编辑工作流" : "新建自定义工作流"}
      hint="主控先规划，再按下列阶段执行。每个阶段可单独设置说明、权限和并行方式。"
      wide
      onClose={close}
      footer={
        <>
          {custom && (
            <button
              className="danger"
              onClick={() => setRemoveConfirmation(true)}
            >
              <Trash />
              删除
            </button>
          )}
          <button onClick={close}>取消</button>
          {custom && (
            <button
              disabled={!valid}
              onClick={() =>
                save({
                  ...draft,
                  id: crypto.randomUUID(),
                  title: (draft.title + " 副本").slice(0, 42),
                })
              }
            >
              <Copy />
              另存为
            </button>
          )}
          <button
            className="strong"
            disabled={!valid}
            onClick={() => save({ ...draft, title: draft.title.trim() })}
          >
            保存工作流
          </button>
        </>
      }
    >
      <div className="form-row flow-title">
        <label>
          工作流名称
          <input
            value={draft.title}
            maxLength={42}
            onChange={(e) => set({ ...draft, title: e.target.value })}
          />
        </label>
        <label>
          用途说明
          <input
            value={draft.description}
            maxLength={140}
            onChange={(e) => set({ ...draft, description: e.target.value })}
          />
        </label>
      </div>
      <div className="inline spaced">
        <h3>阶段顺序 · {stages.length} / 10</h3>
        <button
          className="soft"
          onClick={() =>
            set({ ...draft, stages: [stage("analysis", "新阶段")] })
          }
        >
          从空白开始
        </button>
      </div>
      {stages.map((s, i) => {
        const editable = s.kind === "build" || s.kind === "test";
        return (
          <div className="edit-stage" key={i}>
            <div className="stage-head">
              <span className="stage-n">{i + 1}</span>
              <input
                aria-label={"阶段名称 " + (i + 1)}
                value={s.title}
                maxLength={48}
                onChange={(e) => change(i, { title: e.target.value })}
              />
              <select
                aria-label={"阶段类型 " + (i + 1)}
                value={s.kind}
                onChange={(e) => {
                  const k = e.target.value as Kind;
                  change(
                    i,
                    stage(
                      k,
                      Object.values(kinds).includes(s.title) ||
                        s.title === "新阶段"
                        ? kinds[k]
                        : s.title,
                      s.instruction,
                    ),
                  );
                }}
              >
                {Object.entries(kinds).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button title="上移" disabled={!i} onClick={() => move(i, -1)}>
                <ArrowUp />
              </button>
              <button
                title="下移"
                disabled={i === stages.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </button>
              <button
                title="移除阶段"
                disabled={stages.length <= 1}
                onClick={() =>
                  set({ ...draft, stages: stages.filter((_, n) => n !== i) })
                }
              >
                <Trash />
              </button>
            </div>
            <textarea
              aria-label={"阶段说明 " + (i + 1)}
              value={s.instruction}
              maxLength={700}
              rows={2}
              onChange={(e) => change(i, { instruction: e.target.value })}
              placeholder="填写此阶段的任务与验收要求"
            />
            <div className="inline spaced">
              <label className="check-field">
                <input
                  type="checkbox"
                  disabled={["summary", "slides", "test"].includes(s.kind)}
                  checked={s.parallel}
                  onChange={(e) => change(i, { parallel: e.target.checked })}
                />
                允许独立任务并行
              </label>
              <div className="inline">
                <small>阶段上限</small>
                <Level
                  value={s.access}
                  label={"阶段权限 " + (i + 1)}
                  disabled={!editable}
                  change={(v: Access) => change(i, { access: v })}
                />
              </div>
            </div>
          </div>
        );
      })}
      <button
        className="dash-button"
        disabled={stages.length >= 10}
        onClick={() =>
          set({ ...draft, stages: [...stages, stage("analysis", "新阶段")] })
        }
      >
        <Plus />
        添加阶段
      </button>
      <p className="caption">
        阶段类型决定允许的操作。只有开发和 PPT
        阶段能提交文件，审查与汇总始终只读。测试阶段选择「完全权限」后，仍需批准实际命令。
      </p>
    </Sheet>
    {removeConfirmation && <Sheet
      title="删除工作流"
      onClose={() => setRemoveConfirmation(false)}
      footer={<>
        <button onClick={() => setRemoveConfirmation(false)}>取消</button>
        <button className="strong" onClick={() => { setRemoveConfirmation(false); remove(); }}>确定删除</button>
      </>}
    >
      <p>从模板列表删除这个工作流？已选用它的草稿和历史会话会保留原有阶段。</p>
    </Sheet>}
  </>;
}

type Tab = "members" | "access" | "routing";
export function Settings({
  draft,
  edit,
  promote,
  flow,
  tab,
  options,
  issue,
  close,
  save,
  refresh,
  checking,
}: {
  draft: Config;
  edit: (next: Config) => void;
  promote: (index: number) => void;
  flow: Flow;
  tab: Tab | "add";
  options: Route[];
  issue: (r: Route) => string;
  close: () => void;
  save: (next: Config) => void;
  refresh: () => void;
  checking: boolean;
}) {
  const [panel, go] = useState<Tab>(tab === "add" ? "members" : tab);
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>({});
  const [responseErrors, setResponseErrors] = useState<Record<string, string>>({});
  const [capacityDrafts, setCapacityDrafts] = useState({
    parallel: String(draft.parallel),
    accountLimit: String(draft.accountLimit),
  });
  const [reasoningMeta, setReasoningMeta] = useState<Record<string, ReasoningMeta>>({});
  const reasoningRequested = useRef(new Set<string>());
  const jump = useRef<HTMLHeadingElement>(null);
  function goToPicker() {
    jump.current?.scrollIntoView({ block: "start" });
  }
  useEffect(() => {
    if (tab !== "add") return;
    const frame = requestAnimationFrame(goToPicker);
    return () => cancelAnimationFrame(frame);
  }, [tab]);

  const patch = (props: Partial<Config>) => edit({ ...draft, ...props });
  const members = draft.members;
  // Load reasoning metadata as soon as the project member panel is available.
  // Focus remains a fallback for a member added while the request is in flight.
  const loadReasoning = (item: (typeof members)[number]) => {
    if (!reasoningRuntime(item.route) || reasoningRequested.current.has(item.route.id)) return;
    reasoningRequested.current.add(item.route.id);
    void loadReasoningMeta(item.route).then((meta) => {
      setReasoningMeta((current) => ({ ...current, [item.route.id]: meta }));
    });
  };
  useEffect(() => {
    for (const item of members) loadReasoning(item);
  }, [members]);
  useEffect(() => {
    setResponseDrafts((current) => {
      const next = { ...current };
      for (const member of members) {
        if (next[member.route.id] === undefined) {
          next[member.route.id] = String(normalizeAgentResponseLimit(member.responseLimit));
        }
      }
      for (const id of Object.keys(next)) {
        if (!members.some((member) => member.route.id === id)) delete next[id];
      }
      return next;
    });
    setResponseErrors((current) => {
      const next = { ...current };
      for (const id of Object.keys(next)) {
        if (!members.some((member) => member.route.id === id)) delete next[id];
      }
      return next;
    });
  }, [members]);
  useEffect(() => {
    setCapacityDrafts({
      parallel: String(draft.parallel),
      accountLimit: String(draft.accountLimit),
    });
  }, [draft.parallel, draft.accountLimit]);
  const move = (from: number, to: number) =>
    edit(reorderMembers(draft, from, to));
  const orderMode = draft.orderMode ?? "parallel";
  const updateMember = (
    idx: number,
    props: Partial<(typeof members)[number]>,
  ) =>
    patch({
      members: members.map((m, i) => (i === idx ? { ...m, ...props } : m)),
    });
  const remaining = options.filter(
    (r) => !members.some((m) => modelDisplayKey(m.route) === modelDisplayKey(r)),
  );
  const warning = checkSettings(draft, flow, issue);
  function validateResponseLimits() {
    const errors: Record<string, string> = {};
    const values: Record<string, number> = {};
    for (const member of members) {
      const text = responseDrafts[member.route.id] ?? String(normalizeAgentResponseLimit(member.responseLimit));
      const parsed = parseAgentResponseLimitDraft(text);
      if (parsed.error) errors[member.route.id] = parsed.error;
      else values[member.route.id] = parsed.value!;
    }
    setResponseErrors(errors);
    if (Object.keys(errors).length) return null;
    return values;
  }
  function commitResponseLimits() {
    const values = validateResponseLimits();
    if (!values) return null;
    return members.map((member) => ({
      ...member,
      responseLimit: values[member.route.id],
    }));
  }
  function commitCapacity(key: "parallel" | "accountLimit") {
    const text = capacityDrafts[key].trim();
    const value = Number(text);
    if (Number.isInteger(value) && value >= MIN_PROJECT_CONCURRENCY && value <= MAX_PROJECT_CONCURRENCY) {
      patch(key === "parallel" ? { parallel: value } : { accountLimit: value });
      return;
    }
    setCapacityDrafts((current) => ({ ...current, [key]: String(draft[key]) }));
  }
  const modifyRule = (idx: number, r: Partial<Rule>) =>
    patch({
      rules: draft.rules.map((rule, i) =>
        idx === i ? { ...rule, ...r } : rule,
      ),
    });
  const remove = (idx: number) =>
    edit(withoutMember(draft, members[idx].route.id));
  return (
    <Sheet
      title="项目设置"
      hint="设置只影响这个文件夹里的新任务。执行时会固定本轮配置。"
      wide
      onClose={close}
      footer={
        <>
          {warning && <small className="problem">{warning}</small>}
          <button onClick={close}>取消</button>
          <button
            className="strong"
            disabled={
              !members.length || draft.rules.some((r) => !r.path.trim()) || Object.keys(responseErrors).length > 0
            }
            onClick={() => {
              const committedMembers = commitResponseLimits();
              if (!committedMembers) return;
              save({
                ...draft,
                members: committedMembers,
                rules: draft.rules.map((r) => ({ ...r, path: r.path.trim() })),
              });
            }}
          >
            保存设置
          </button>
        </>
      }
    >
      <div className="segments sticky-tabs">
        {(
          [
            ["members", "模型池与主控", UsersThree],
            ["access", "权限与测试", ShieldCheck],
            ["routing", "阶段与调度", ArrowsClockwise],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            aria-pressed={key === panel}
            onClick={(e) => {
              go(key);
              e.currentTarget.closest(".sheet-content")?.scrollTo({ top: 0 });
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      {panel === "members" && (
        <>
          <div className="inline spaced">
            <h3>获准成员 · {members.length} / 12</h3>
            <button className="text-action jump-add" onClick={goToPicker}>
              <Plus />
              添加模型
            </button>
            <button
              className="soft"
              onClick={() => {
                clearReasoningMetaCache();
                reasoningRequested.current.clear();
                setReasoningMeta({});
                refresh();
              }}
              disabled={checking}
            >
              <ArrowsClockwise className={checking ? "turn" : ""} />
              重新检测
            </button>
          </div>
          <p className="caption">
            主控固定在第一位，其他成员可拖动排序。专长与优先级相当时优先选靠前的成员，优先级
            5 最高。
            当前采用「{orderModes[orderMode]}」，可在「阶段与调度」更改。
          </p>
          <div data-order-list className="member-stack">
            {members.map((m, i) => (
              <div
                className="participant"
                data-order-item={m.route.id}
                key={m.route.id}
                style={mark(m.route)}
              >
                <div className="inline">
                  <MemberGrip
                    index={i}
                    total={members.length}
                    label={m.label}
                    move={move}
                  />
                  <Portrait route={m.route} size={38} />
                  <div className="flex-text">
                    <strong>{m.label}</strong>
                    <small>
                      {describeRoute(m.route)} · {m.route.model}
                    </small>
                    {issue(m.route) && (
                      <small className="problem">{issue(m.route)}</small>
                    )}
                  </div>
                  {i > 0 && (
                    <div className="nudge">
                      <button
                        aria-label={"上移 " + m.label}
                        title="上移"
                        disabled={i === 1}
                        onClick={() => move(i, i - 1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        aria-label={"下移 " + m.label}
                        title="下移"
                        disabled={i === members.length - 1}
                        onClick={() => move(i, i + 1)}
                      >
                        <ArrowDown />
                      </button>
                    </div>
                  )}
                  <button
                    className="pick-lead"
                    disabled={i === 0}
                    aria-label={"设为主控 " + m.label}
                    aria-pressed={draft.main === i + 1}
                    title={i === 0 ? "主控固定在第一位" : "设为主控并移到首位"}
                    onClick={(e) => {
                      promote(i);
                      e.currentTarget
                        .closest(".sheet-content")
                        ?.scrollTo({ top: 0 });
                    }}
                  >
                    <Crown weight={draft.main === i + 1 ? "fill" : "regular"} />
                    {draft.main === i + 1 ? "主控" : "设为主控"}
                  </button>
                  <button title={"移除 " + m.label} onClick={() => remove(i)}>
                    <Trash />
                  </button>
                </div>
                <div className="member-details">
                  <label className="member-skill">
                    专长
                    <input
                      aria-label={"专长 " + m.label}
                      maxLength={240}
                      value={m.skill}
                      onChange={(e) =>
                        updateMember(i, { skill: e.target.value })
                      }
                    />
                  </label>
                  <label className="member-response-limit">
                    答复上限（字符）
                    <input
                      aria-label={`答复上限 ${m.label}`}
                      type="text"
                      inputMode="numeric"
                      list="agent-response-limits"
                      value={responseDrafts[m.route.id] ?? String(normalizeAgentResponseLimit(m.responseLimit))}
                      title="按 Unicode 字符计算，不是 token。默认 5000，可填 10000 或自定义值。"
                      onChange={(e) => {
                        const value = e.target.value;
                        setResponseDrafts((current) => ({ ...current, [m.route.id]: value }));
                        setResponseErrors((current) => {
                          if (!current[m.route.id]) return current;
                          const next = { ...current };
                          delete next[m.route.id];
                          return next;
                        });
                      }}
                      onBlur={() => {
                        const text = responseDrafts[m.route.id] ?? String(normalizeAgentResponseLimit(m.responseLimit));
                        const parsed = parseAgentResponseLimitDraft(text);
                        if (parsed.error) {
                          setResponseErrors((current) => ({ ...current, [m.route.id]: parsed.error! }));
                          return;
                        }
                        setResponseErrors((current) => {
                          const next = { ...current };
                          delete next[m.route.id];
                          return next;
                        });
                        updateMember(i, { responseLimit: parsed.value! });
                        setResponseDrafts((current) => ({ ...current, [m.route.id]: String(parsed.value) }));
                      }}
                    />
                    {responseErrors[m.route.id] && (
                      <small className="problem" role="alert">{responseErrors[m.route.id]}</small>
                    )}
                  </label>
                  {(() => {
                    const meta = reasoningMetaFor(m.route, reasoningMeta[m.route.id]);
                    const choices = reasoningChoices(meta);
                    const value = reasoningValue(meta, m.reasoning, m.route);
                    const selected = value && !choices.some((choice) => choice.value === value)
                      ? [{ value, label: reasoningLabel(value) }, ...choices]
                      : choices;
                    return (
                      <label className="member-reasoning">
                        思考等级
                        <select
                          aria-label={`思考等级 ${m.label}`}
                          value={value}
                          disabled={reasoningMeta[m.route.id]?.locked === true || (!meta && !!reasoningRuntime(m.route))}
                          onFocus={() => loadReasoning(m)}
                          title={reasoningMeta[m.route.id]?.locked
                            ? "当前模型来源已公布思考等级，无法手动调整"
                            : meta?.source === "unavailable"
                              ? "未读取到思考等级，使用模型默认值"
                              : "思考等级按项目成员单独保存"}
                          onChange={(e) => updateMember(i, { reasoning: e.target.value || undefined })}
                        >
                          {selected.map((choice) => (
                            <option key={choice.value || "default"} value={choice.value}>{choice.label}</option>
                          ))}
                        </select>
                        <small>{reasoningHint(meta, m.route)}</small>
                      </label>
                    );
                  })()}
                  <label className="member-priority">
                    优先级
                    <select
                      value={m.priority}
                      onChange={(e) =>
                        updateMember(i, { priority: Number(e.target.value) })
                      }
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label className="member-access">
                    权限上限
                    <Level
                      value={m.access}
                      label={"成员权限 " + m.label}
                      change={(v: Access) => updateMember(i, { access: v })}
                    />
                  </label>
                </div>
                <RateFields member={m} change={(rate) => updateMember(i, { rate })} />
              </div>
            ))}
          </div>
          <datalist id="agent-response-limits">
            <option value={DEFAULT_AGENT_RESPONSE_LIMIT} />
            <option value={10_000} />
          </datalist>
          <h3 ref={jump} id="add-project-model">
            添加模型 · 已选 {members.length} / 12
          </h3>
          <ModelPicker
            routes={remaining}
            context="project"
            issue={issue}
            full={members.length >= 12}
            select={(r) => patch({ members: [...members, member(r)] })}
          />
        </>
      )}
      {panel === "access" && (
        <>
          <div className="inline spaced">
            <h3>项目权限上限</h3>
            <button
              className="soft"
              onClick={() =>
                patch({
                  members: members.map((m) => ({
                    ...m,
                    access: draft.permission,
                  })),
                  rules: draft.rules.map((r) => ({
                    ...r,
                    access: r.access === "deny" ? "deny" : draft.permission,
                  })),
                })
              }
            >
              同步给所有成员和可见模块
            </button>
          </div>
          <div className="access-choices">
            {(["read", "write", "full"] as Access[]).map((a, i) => (
              <button
                key={a}
                aria-pressed={draft.permission === a}
                onClick={() =>
                  patch({
                    permission: a,
                    ...(a === "full" ? {} : { test: "static" as const }),
                  })
                }
              >
                <strong>{levels[a]}</strong>
                <small>
                  {
                    [
                      "只能分析、规划与审查",
                      "可提交差异，验收后落盘",
                      "读写并可申请运行测试",
                    ][i]
                  }
                </small>
                {a === draft.permission && <Check weight="bold" />}
              </button>
            ))}
          </div>
          <p className="caption">
            以项目、成员、模块和阶段中更严格的权限为准。完全权限限于项目工具，保留测试授权和最终写入确认。
          </p>
          <h3>成员权限</h3>
          {members.map((m, i) => (
            <div className="permission-row" key={m.route.id}>
              <Portrait route={m.route} size={27} />
              <span className="flex-text">
                {m.label}
                <small>{describeRoute(m.route)}</small>
              </span>
              <Level
                value={m.access}
                label={"权限上限 " + m.label}
                change={(access: Access) => updateMember(i, { access })}
              />
            </div>
          ))}
          <h3>文件与模块</h3>
          <p className="caption">
            填写相对路径，例如 src/core 或
            README.md，目录规则包含全部子项。禁止访问的目录不列入模型清单。密钥、隐藏目录及链接默认排除。
          </p>
          {draft.rules.map((r, i) => (
            <div className="inline path-rule" key={i}>
              <input
                aria-label={"模块路径 " + (i + 1)}
                value={r.path}
                placeholder="docs/private"
                maxLength={440}
                onChange={(e) => modifyRule(i, { path: e.target.value })}
              />
              <Level
                value={r.access}
                label={"模块权限 " + (i + 1)}
                deny
                change={(access: Rule["access"]) => modifyRule(i, { access })}
              />
              <button
                aria-label="删除模块规则"
                onClick={() =>
                  patch({ rules: draft.rules.filter((_, n) => n !== i) })
                }
              >
                <Trash />
              </button>
            </div>
          ))}
          <button
            className="dash-button"
            disabled={draft.rules.length >= 48}
            onClick={() =>
              patch({ rules: [...draft.rules, { path: "", access: "read" }] })
            }
          >
            <Plus />
            添加模块规则
          </button>
          <h3>
            <Flask /> 本机测试
          </h3>
          {flow.stages.some((s) => s.kind === "test") ? (
            <>
              <label>
                测试方式
                <select
                  aria-label="测试方式"
                  value={draft.test}
                  onChange={(e) =>
                    patch({ test: e.target.value as Config["test"] })
                  }
                >
                  {Object.entries(checks).map(([k, v]) => (
                    <option
                      value={k}
                      key={k}
                      disabled={draft.permission !== "full" && k !== "static"}
                    >
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <code className="cmd">{commands[draft.test]}</code>
              <p className="caption">
                选择「完全权限」可启用外部测试。测试在独立副本运行，不安装依赖，使用本机已有工具。核对命令及代码后才启动。副本不能阻止不可信代码访问系统，测试摘要会提供给后续成员。
              </p>
            </>
          ) : (
            <small>
              当前工作流没有测试阶段。可在编辑器里加入「本机测试」。
            </small>
          )}
        </>
      )}
      {panel === "routing" && (
        <>
          <h3>成员执行顺序</h3>
          <select
            aria-label="成员执行顺序"
            value={orderMode}
            onChange={(e) =>
              patch({ orderMode: e.target.value as keyof typeof orderModes })
            }
          >
            {Object.entries(orderModes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <p className="caption">
            {orderMode === "specialty"
              ? "同一阶段内，已有分组和相同专长的成员按列表顺序依次执行，不同组可以并行。"
              : orderMode === "serial"
                ? "同一阶段按成员顺序一次执行一个任务，适合需要逐个处理的工作。"
                : "按成员顺序派发已就绪的任务，有空位就并行，不等待同组成员完成。"}{" "}
            阶段约束、任务依赖和文件锁始终优先。排序不会更换主控或指定的执行者。
          </p>
          {!isDiagnostic(flow) && <>
            <h3>多模块交付</h3>
            <label className="check-field">
              <input type="checkbox" checked={!!draft.moduleMode}
                onChange={e=>patch({moduleMode:e.target.checked})} />
              允许一层模块负责人和独立集成审查
            </label>
            <p className="caption">
              适用于多份交付需要核对接口的任务。单项任务仍可直派，分组和集成范围在批准前确认。
              负责人核对、子任务和审查共享 16 项任务上限，仍受现有顺序、并发和权限限制。
            </p>
          </>}
          <h3>并发与修订</h3>
          <div className="form-row">
            <label>
              项目并发上限
              <input
                type="number"
                min={MIN_PROJECT_CONCURRENCY}
                max={MAX_PROJECT_CONCURRENCY}
                step={1}
                aria-label="项目并发上限"
                value={capacityDrafts.parallel}
                onChange={(e) => setCapacityDrafts((current) => ({ ...current, parallel: e.target.value }))}
                onBlur={() => commitCapacity("parallel")}
              />
              <small>1–{MAX_PROJECT_CONCURRENCY} 个任务，默认 2</small>
            </label>
            <label>
              同一账号并发上限
              <div className="capacity-controls">
                <input
                  type="number"
                  min={MIN_PROJECT_CONCURRENCY}
                  max={MAX_PROJECT_CONCURRENCY}
                  step={1}
                  aria-label="自定义账号并发上限"
                  value={capacityDrafts.accountLimit}
                  onChange={(e) => setCapacityDrafts((current) => ({ ...current, accountLimit: e.target.value }))}
                  onBlur={() => commitCapacity("accountLimit")}
                />
                <select
                  aria-label="同一账号并发"
                  value={draft.accountLimit}
                  onChange={(e) => patch({ accountLimit: Number(e.target.value) })}
                >
                  {Array.from({ length: MAX_PROJECT_CONCURRENCY }, (_, index) => index + 1).map((value) => (
                    <option key={value} value={value}>{value} 个</option>
                  ))}
                </select>
              </div>
              <small>允许同一账号下多个独立任务，默认 2</small>
            </label>
          </div>
          <p className="caption">
            同一模型可以在不同任务中并发使用，每个任务保留独立上下文和任务编号。Magpie
            按模型所属供应商分组，直连接口按地址分组。本轮有{" "}
            {new Set(members.map((m) => owner(m.route))).size}{" "}
            个账号组。只有文件范围和依赖互不冲突时才并行。
          </p>
          {isDiagnostic(flow) ? (
            <p className="caption">
              此流程只诊断问题，不改文件。测试失败后继续汇总报告，并保留未通过状态。
            </p>
          ) : (
            <>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={draft.repair}
                  onChange={(e) => patch({ repair: e.target.checked })}
                />
                测试或审查未通过时，允许按回退次数修订并复验
              </label>
              <label>
                最大回退次数
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={draft.maxRollback ?? 2}
                  disabled={!draft.repair}
                  onChange={(e) =>
                    patch({
                      maxRollback: Math.max(
                        0,
                        Math.min(8, Number(e.target.value) || 0),
                      ),
                    })
                  }
                />
                <small>默认 2 次，按自动修订批次计数。关闭、设为 0 或用尽后等待人工处理，代写需要另行授权。</small>
              </label>
            </>
          )}
          <h3>阶段绑定 · {flow.title}</h3>
          {flow.stages.map((s, i) => {
            const k = flow.id + "." + i;
            const summary = s.kind === "summary";
            return (
              <div className="permission-row" key={i}>
                <span className="stage-n">{i + 1}</span>
                <span className="flex-text">
                  {s.title}
                  <small>
                    {levels[s.access]}上限 ·{" "}
                    {s.parallel ? "可拆分并行" : "单任务"}
                  </small>
                </span>
                <select
                  aria-label={"固定模型 " + s.title}
                  disabled={summary}
                  value={
                    summary
                      ? members[draft.main - 1]?.route.id
                      : draft.bindings[k] || ""
                  }
                  onChange={(e) =>
                    patch({
                      bindings: { ...draft.bindings, [k]: e.target.value },
                    })
                  }
                >
                  <option value="">主控自动挑选</option>
                  {members.map((m) => (
                    <option key={m.route.id} value={m.route.id}>
                      {m.label} · {labels[m.route.engine]}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          <div className="callout">
            <Warning />
            每轮最多 16 个子任务、64
            次模型请求。代理失效或拒绝授权时停止，保留错误原因，不自动切换供应商。
          </div>
        </>
      )}
    </Sheet>
  );
}
