import type { BotGroupTaskInput, BotGroupTaskView, BotGroupMessageExecution, BotTaskRun } from "../../src/botGroupTasks";
import type { BotMessageSearchHit, BotMessageSearchRequest } from "../../src/botMessageSearch";
import type { BotReport, BotReportSettings } from "../../src/botReports";
import type { RoutineMissBatch, RoutineMissList, RoutineReceipt } from "../../src/botRoutineRecovery";
import type { BotTaskTemplate, BotTaskTemplateInput } from "../../src/botTaskTemplates";
import type { BotMessage, BotRun, BotScope, BotWorkspaceData, GithubWrite } from "../../src/botsClient";

type Routine = { id: string; [key: string]: unknown };
type Routines = Map<string, Routine[]>;
type Conversations = Map<string, BotMessage[]>;

const release = { kind: "group", id: "release-group" } as const;
const workdir = "F:/fixture/发布项目";
const firstMessage = "release-request";
const firstTemplate = "release-template";
const dailyRoutine = "release-daily";
const day = 86_400_000;
const now = Date.parse("2026-12-12T16:35:00+08:00");
const initialRunTime = Date.parse("2026-12-12T16:20:00+08:00");
const missed = Date.parse("2026-12-11T09:00:00+08:00");

export function createBotCollaborationFixture(
  workspace: BotWorkspaceData,
  conversations: Conversations,
  routines: Routines,
) {
  let serial = 0;
  const nextId = (kind: string) => kind + "-" + ++serial;
  const tick = () => now + ++serial * 1000;
  workspace.profiles = [
    { id: "needs", name: "需求助手", avatar: "review", instructions: "核对发布范围、版本号与变更清单", agent: "claude_code", directory: workdir, skills: [], mcpServers: [] },
    { id: "builder", name: "构建助手", avatar: "copper-mechanic", instructions: "构建与排查 Windows 安装包", agent: "codex", directory: workdir, skills: [], mcpServers: [] },
    { id: "tester", name: "测试助手", avatar: "bamboo-wanderer", instructions: "验证安装并运行回归", agent: "pi", directory: workdir, skills: [], mcpServers: [] },
  ];
  const memberIds = ["needs", "builder", "tester"];
  workspace.groups = [
    { id: release.id, name: "发布工作群", directory: workdir, members: memberIds, lead: "needs", autoAssign: false, archived: false },
    { id: "archive-group", name: "历史发布群", directory: workdir, members: ["builder", "tester"], lead: "builder", autoAssign: false, archived: true },
  ];
  workspace.previews = {
    "group:release-group": { text: "Windows 发布检查进行中", createdAt: now - 60_000 },
    "bot:needs": { text: "版本号核对完成", createdAt: now - 20 * 60_000 },
    "bot:builder": { text: "正在排查构建", createdAt: now - 40 * 60_000 },
    "bot:tester": { text: "等待验证构建", createdAt: now - 60 * 60_000 },
  };

  type RunStatus = "completed" | "failed" | "queued" | "running" | "cancelled";
  function makeRun(scope: BotScope, args: {
    id: string;
    member: string;
    text?: string;
    request: string;
    at: number;
    status: RunStatus;
    error?: string;
    artifacts?: string[];
    elapsed?: number;
  }): BotRun {
    const { id, member, text, request, at, status, error, artifacts, elapsed = 18_000 } = args;
    const bot = workspace.profiles.find(profile => profile.id === member);
    if (!bot) throw new Error("夹具没有对应 Bot");
    return {
      id, botId: member, botName: bot.name, threadId: "bot:" + scope.kind + ":" + scope.id + ":" + member + ":fixture",
      error, cancelled: status === "cancelled",
      round: {
        id: id + "-round", requestId: id, text: request, primary: bot.agent, mode: "reply", status, createdAt: at,
        steps: [{
          id: id + "-step", agent: bot.agent, role: "reply", status, text, error, artifacts, hasChanges: false,
          startedAt: status === "queued" ? undefined : at,
          finishedAt: status === "queued" || status === "running" ? undefined : at + elapsed,
        }],
      },
    };
  }

  const request = "帮我完成 Windows 发布检查";
  const scopeEntries = (scope: BotScope) => conversations.get(scope.id) ?? [];
  const addMessage = (scope: BotScope, message: BotMessage) => {
    conversations.set(scope.id, [...scopeEntries(scope), message]);
    workspace.previews = {
      ...workspace.previews,
      [scope.kind + ":" + scope.id]: { text: message.text, createdAt: message.createdAt },
    };
    return message;
  };
  conversations.set(release.id, [{
    id: firstMessage, text: request, createdAt: initialRunTime,
    runs: [
      makeRun(release, {
        id: "release-needs", member: "needs", request, at: initialRunTime + 42_000, status: "completed",
        text: "Windows 发布清单已准备好，包括核对版本号、构建安装包和验证安装。",
      }),
      makeRun(release, {
        id: "release-builder", member: "builder", request, at: initialRunTime + 5 * 60_000 + 25_000, status: "failed",
        error: "缺少 release.json。", elapsed: 155_000,
        text: "构建失败，缺少 release.json。补齐配置后可以重试。",
      }),
      makeRun(release, {
        id: "release-tester", member: "tester", request, at: initialRunTime + 9 * 60_000, status: "completed",
        text: "已收到构建结果。安装验证等构建完成后再开始。",
      }),
    ],
  }]);
  const seedConversation = (scope: BotScope, member: string, text: string, reply: string, createdAt: number, attachments?: string[]) => {
    const id = scope.id + "-first";
    conversations.set(scope.id, [{ id, text, attachments, createdAt, runs: [makeRun(scope, {
      id: id + "-run", member, request: text, at: createdAt, status: "completed", text: reply,
    })] }]);
  };
  seedConversation({ kind: "bot", id: "builder" }, "builder", "检查 Windows 安装包的配置", "安装包应包含 release.json 和签名。", initialRunTime - day);
  seedConversation({ kind: "bot", id: "tester" }, "tester", "列出需要验证的内容", "请确认安装包可以解压、安装与卸载。", initialRunTime - 2 * day, ["F:/fixture/安装包测试说明.md"]);
  seedConversation({ kind: "group", id: "archive-group" }, "tester", "归档旧版本安装包", "旧版本安装包已核对。", initialRunTime - 5 * day);

  const createTask = (id: string, title: string, assigneeId: string, manualStatus: BotGroupTaskInput["manualStatus"], dependsOn: string[], messageId: string | null): BotGroupTaskView => ({
    id, title, assigneeId, manualStatus, dependsOn, messageId, revision: 1,
    description: title === "构建安装包" ? "构建 Windows 安装包并检查发布配置。" : "",
    status: manualStatus, blockedBy: [], createdAt: initialRunTime, updatedAt: initialRunTime, runs: [],
  });
  const tasks = new Map<string, BotGroupTaskView[]>([[release.id, [
    createTask("verify-version", "核对版本号", "needs", "completed", [], null),
    createTask("build-installer", "构建安装包", "builder", "open", ["verify-version"], firstMessage),
    createTask("verify-installer", "验证安装", "tester", "open", ["build-installer"], null),
  ]]]);
  const taskTemplates = new Map<string, BotTaskTemplate[]>([[release.id, [{
    id: firstTemplate, title: "Windows 发布检查", prompt: "帮我完成 Windows {{版本}} 发布检查，记录安装包、签名和验证结果。",
    sourceMessageId: firstMessage, revision: 1, updatedAt: initialRunTime,
  }]]]);

  const recoveryBatches = new Map<string, RoutineMissBatch[]>([[dailyRoutine, [{
    id: "release-miss", firstScheduledAt: missed, lastScheduledAt: missed, count: 1,
    pendingCount: 1, pendingAts: [missed], status: "pending", canReplay: true,
    hasMorePending: false, hasMoreActions: false, actions: [],
  }]]]);
  routines.set(release.id, [{
    id: dailyRoutine, scope: release, name: "每日发布检查", prompt: "核对发布与验证状态",
    trigger: { kind: "daily", hour: 9, minute: 0 }, enabled: true, quiet: false, github: false,
    nextRunAt: missed + 2 * day, lastRunAt: missed + day, missedCount: 1,
    recent: [{ at: missed + day, scheduledAt: missed + day, manual: false, status: "dispatched", messageId: firstMessage }],
  }]);

  let settings: BotReportSettings = { enabled: true, hour: 9, minute: 0 };
  const repo = "fixture/crewvela";
  const writes: GithubWrite[] = [
    { id: "github-first", scope: release, repo, action: { kind: "comment", pull: 42, body: "先确认安装环境。" }, phase: "pending", createdAt: now - 40_000 },
    { id: "github-target", scope: release, repo, action: { kind: "comment", pull: 42, body: "再确认安装包签名。" }, phase: "pending", createdAt: now - 20_000 },
  ];
  const reportDate = "2026-12-12";
  const reports = new Map<string, BotReport>();
  function makeReport(generatedAt: number): BotReport {
    const remaining = recoveryBatches.get(dailyRoutine)?.[0].pendingCount ?? 0;
    const failedBuild = readExecution(release.id, firstMessage, "builder").status === "failed";
    const common = { scope: release, scopeName: "发布工作群", newInWindow: true };
    const entries: BotReport["entries"] = [
      ...["核对版本号", "确认提交记录", "检查变更清单", "提交测试结果"].map((title, i) => ({
        ...common, id: "done-" + i, kind: "completed" as const, state: "completed", title,
        at: initialRunTime + i * 60_000, messageId: firstMessage,
      })),
      { ...common, id: "install-result", kind: failedBuild ? "problem" : "completed", state: failedBuild ? "failed" : "completed",
        title: "构建安装包", at: initialRunTime + 8 * 60_000, messageId: firstMessage },
      ...writes.filter(write => write.phase === "pending").map(write => ({
        ...common, id: write.id, kind: "attention" as const, state: "githubApproval",
        title: write.id === "github-first" ? "安装环境审批" : "安装包签名审批",
        at: write.createdAt, githubWriteId: write.id,
      })),
      { ...common, id: "install-waiting", kind: "groupTask", state: failedBuild ? "blocked" : "open", title: "验证安装", taskId: "verify-installer" },
    ];
    if (remaining) entries.push({
      ...common, id: "checked-missed", kind: "missedRoutine", state: "missedPending", title: "每日发布检查",
      count: remaining, inWindowCount: remaining, routineId: dailyRoutine, at: missed,
    });
    return {
      date: reportDate, fromAt: missed, toAt: generatedAt, generatedAt, scheduledAt: missed + day,
      counts: (["completed", "problem", "attention", "groupTask", "missedRoutine"] as const).map(kind => {
        const total = entries.filter(entry => entry.kind === kind).reduce((sum, entry) => sum + (entry.count ?? 1), 0);
        return { kind, total, inWindow: total };
      }),
      entries,
    };
  }
  const getGroup = (id: string) => {
    const group = workspace.groups.find(item => item.id === id);
    if (!group) throw new Error("找不到群聊");
    return group;
  };
  const archived = (scope: BotScope) => scope.kind === "group" && getGroup(scope.id).archived;
  const writable = (scope: BotScope) => {
    if (archived(scope)) throw new Error("请先恢复已归档的群聊");
  };
  const taskRows = (id: string) => tasks.get(id) ?? [];

  function readExecution(groupId: string, messageId: string, memberId?: string): BotGroupMessageExecution {
    const group = getGroup(groupId);
    const message = conversations.get(groupId)?.find(entry => entry.id === messageId);
    if (!message) throw new Error("原消息不在当前群聊");
    const superseded = new Set(message.runs.map(run => run.supersedes));
    const chain = new Map(message.runs.map(run => [run.id, run]));
    const originalMember = (run: BotRun): string => {
      const original = run.supersedes ? chain.get(run.supersedes) : undefined;
      return original ? originalMember(original) : run.botId;
    };
    const runs = message.runs.filter(run => !superseded.has(run.id) && (!memberId || originalMember(run) === memberId)).map((run): BotTaskRun => {
      const step = run.round?.steps[0];
      const status = run.cancelled ? "cancelled" : run.round?.status ?? "unknown";
      const startedAt = step?.startedAt ?? null;
      const finishedAt = step?.finishedAt ?? null;
      return {
        id: run.id, botId: run.botId, botName: run.botName, status, startedAt, finishedAt,
        elapsedMs: startedAt != null && finishedAt != null ? finishedAt - startedAt : null,
        error: step?.error ?? run.error ?? null, artifacts: step?.artifacts ?? [],
        usage: run.id === "release-builder" ? { inputTokens: 3102, outputTokens: 682, cacheReadTokens: 0, cacheWriteTokens: 0 } : null,
        retryable: !group.archived && ["failed", "cancelled", "interrupted"].includes(status),
        submissionUncertain: false,
      };
    });
    const status = runs.find(run => run.status === "failed")?.status
      ?? runs.find(run => run.status !== "completed")?.status ?? (runs.length ? "completed" : "unknown");
    return { messageId, status, runs, createdAt: message.createdAt, archived: group.archived };
  }

  function readTasks(groupId: string): BotGroupTaskView[] {
    getGroup(groupId);
    const rows = taskRows(groupId);
    const views = new Map(rows.map(task => {
      const execution = task.messageId ? readExecution(groupId, task.messageId, task.id === "build-installer" ? "builder" : undefined) : undefined;
      return [task.id, { ...task, status: execution?.status ?? task.manualStatus, runs: execution?.runs ?? [] }];
    }));
    const done = (id: string, prior: ReadonlySet<string>): boolean => {
      const task = views.get(id);
      if (!task || task.status !== "completed" || prior.has(id)) return false;
      return task.dependsOn.every(dependency => done(dependency, new Set([...prior, id])));
    };
    return [...views.values()].map(task => {
      const blockedBy = task.dependsOn.filter(id => !done(id, new Set([task.id])));
      return {
        ...task,
        blockedBy,
        status: blockedBy.length && !task.messageId ? "blocked" : task.status,
        runs: blockedBy.length ? task.runs.map(run => ({ ...run, retryable: false })) : task.runs,
      };
    });
  }

  const blockedMessage = (groupId: string, messageId: string) =>
    readTasks(groupId).some(task => task.messageId === messageId && task.blockedBy.length > 0);

  reports.set(reportDate, makeReport(now));
  reports.set("2026-12-11", {
    date: "2026-12-11", fromAt: missed - day, toAt: missed, generatedAt: missed, readAt: missed,
    scheduledAt: missed,
    entries: [{
      id: "historical-task", kind: "groupTask", state: "completed", title: "已移除的旧清单项",
      scope: release, scopeName: "发布工作群", newInWindow: true,
      taskId: "removed-task", messageId: firstMessage, at: missed,
    }],
    counts: [{ kind: "groupTask", total: 1, inWindow: 1 }],
  });

  const searchMessages = (search: BotMessageSearchRequest) => {
    const query = search.query.trim().toLowerCase();
    const allScopes = [...workspace.groups.map(group => ({ id: group.id!, kind: "group" as const, name: group.name })),
      ...workspace.profiles.map(profile => ({ id: profile.id!, kind: "bot" as const, name: profile.name }))];
    const hits: BotMessageSearchHit[] = [];
    for (const { name, ...scope } of allScopes) {
      if (search.scope && (search.scope.id !== scope.id || search.scope.kind !== scope.kind)) continue;
      for (const message of scopeEntries(scope)) {
        const selected = message.runs.filter(run => !search.botId || run.botId === search.botId);
        if (search.botId && search.botId !== scope.id && !selected.length) continue;
        if ((search.fromMs !== undefined && message.createdAt < search.fromMs) || (search.toMs !== undefined && message.createdAt > search.toMs)) continue;
        if (search.hasAttachments !== undefined && !!message.attachments?.length !== search.hasAttachments) continue;
        const reply = selected.find(run => run.round?.steps[0].text?.toLowerCase().includes(query));
        const attachment = message.attachments?.find(file => file.toLowerCase().includes(query));
        const artifactRun = selected.find(run => run.round?.steps.some(step =>
          step.artifacts?.some(artifact => artifact.toLowerCase().includes(query)),
        ));
        const artifact = artifactRun?.round?.steps.flatMap(step => step.artifacts ?? []).find(path => path.toLowerCase().includes(query));
        const match = message.text.toLowerCase().includes(query) ? ["message", message.text] as const
          : attachment ? ["attachment", attachment] as const
            : reply ? ["reply", reply.round?.steps[0].text] as const : artifact ? ["artifact", artifact] as const : undefined;
        if (!match?.[1]) continue;
        const run = match[0] === "reply" ? reply : match[0] === "artifact" ? artifactRun : undefined;
        hits.push({
          scope, scopeName: name, archived: archived(scope), messageId: message.id, createdAt: message.createdAt,
          kind: match[0], snippet: match[1], ...(run ? {
            botName: run.botName, botId: run.botId, runId: run.id, roundId: run.round?.id, stepId: run.round?.steps[0].id,
          } : {}),
        });
      }
    }
    hits.sort((a, b) => b.createdAt - a.createdAt);
    const offset = Number(search.cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("无效的分页请求");
    const end = offset + Math.min(2, search.limit ?? 2);
    return { hits: hits.slice(offset, end), nextCursor: end < hits.length ? String(end) : undefined };
  };

  function listMisses(id: string, offset: number): RoutineMissList {
    const batches = recoveryBatches.get(id) ?? [];
    return { batches: batches.slice(offset, offset + 50), pendingCount: batches.reduce((sum, batch) => sum + batch.pendingCount, 0), hasMore: offset + 50 < batches.length };
  }

  const commands = new Set([
    "list_bot_workspace", "load_bot_conversation", "list_bot_routines", "change_bot_run",
    "get_bot_github", "list_bot_github_writes", "decide_bot_github_write",
    "search_bot_messages", "list_bot_group_tasks", "get_bot_group_message_execution",
    "save_bot_group_task", "start_bot_group_task", "delete_bot_group_task",
    "list_bot_task_templates", "save_bot_task_template", "delete_bot_task_template",
    "get_bot_report_settings", "save_bot_report_settings", "list_bot_reports", "generate_bot_report", "mark_bot_report_read",
    "list_bot_routine_misses", "resolve_bot_routine_miss",
  ]);

  function dispatch(command: string, payload: Record<string, unknown>) {
    const scope = payload.scope as BotScope;
    const groupId = String(payload.groupId);
    const id = String(payload.id);
    switch (command) {
      case "list_bot_workspace": return workspace;
      case "load_bot_conversation": return scopeEntries(scope);
      case "list_bot_routines": return routines.get(scope.id) ?? [];
      case "get_bot_github": return scope.id === release.id ? repo : null;
      case "list_bot_github_writes": return writes.filter(item => item.scope.kind === scope.kind && item.scope.id === scope.id);
      case "decide_bot_github_write": {
        const write = writes.find(item => item.id === id && item.scope.kind === scope.kind && item.scope.id === scope.id);
        if (!write || write.phase !== "pending") throw new Error("找不到待审批的 GitHub 写入");
        if (payload.allow !== false) throw new Error("此夹具仅验证拒绝写入");
        write.phase = "denied";
        return write;
      }
      case "search_bot_messages": return searchMessages(payload.search as BotMessageSearchRequest);
      case "list_bot_group_tasks": return readTasks(groupId);
      case "get_bot_group_message_execution": {
        const messageId = String(payload.messageId);
        const view = readExecution(groupId, messageId);
        if (blockedMessage(groupId, messageId)) {
          view.runs = view.runs.map(run => ({ ...run, retryable: false }));
        }
        return view;
      }
      case "save_bot_group_task": {
        writable({ kind: "group", id: groupId });
        const input = payload.input as BotGroupTaskInput;
        const rows = taskRows(groupId);
        const current = rows.find(task => task.id === input.id);
        if (current?.revision !== input.expectedRevision) throw new Error("任务已变化，请刷新后再保存");
        const { expectedRevision, ...data } = input;
        const updatedAt = tick();
        const task: BotGroupTaskView = {
          ...data, revision: (current?.revision ?? 0) + 1, createdAt: current?.createdAt ?? updatedAt, updatedAt,
          status: input.manualStatus, blockedBy: [], runs: [],
        };
        tasks.set(groupId, current ? rows.map(item => item.id === task.id ? task : item) : [...rows, task]);
        return task;
      }
      case "delete_bot_group_task": {
        writable({ kind: "group", id: groupId });
        const rows = taskRows(groupId);
        if (rows.some(item => item.dependsOn.includes(id))) throw new Error("此任务仍被其他任务依赖");
        if (rows.find(item => item.id === id)?.revision !== payload.expectedRevision) throw new Error("任务已变化，请刷新后再删除");
        tasks.set(groupId, rows.filter(task => task.id !== id));
        return;
      }
      case "start_bot_group_task": {
        const target = { kind: "group", id: groupId } as const;
        writable(target);
        const task = taskRows(groupId).find(item => item.id === id);
        if (!task?.assigneeId || task.revision !== payload.expectedRevision || task.messageId) throw new Error("任务无法开始");
        if (readTasks(groupId).find(item => item.id === id)?.blockedBy.length) throw new Error("请先完成前置任务");
        const messageId = nextId("task-message");
        const text = "群聊共享任务：" + task.title;
        const at = tick();
        const run = makeRun(target, { id: nextId("run"), member: task.assigneeId, request: text, at, status: "running", text: "已接手该任务。" });
        addMessage(target, { id: messageId, text, createdAt: at, runs: [run] });
        Object.assign(task, { messageId, revision: task.revision + 1, updatedAt: at });
        return task;
      }
      case "change_bot_run": {
        writable(scope);
        const message = scopeEntries(scope).find(item => item.runs.some(run => run.id === id));
        const run = message?.runs.find(item => item.id === id);
        if (!message || !run) throw new Error("找不到这一项任务");
        if (payload.retry) {
          if (scope.kind === "group" && blockedMessage(scope.id, message.id)) throw new Error("请先完成前置任务");
          if (message.runs.some(item => item.supersedes === id)) throw new Error("这一项任务已重试");
          const retry = makeRun(scope, {
            id: nextId("retry"), member: String(payload.assignee ?? run.botId), request: message.text,
            at: tick(), status: "completed", text: "重试成功。安装包已构建。", artifacts: ["CrewVela.zip"],
          });
          message.runs = [...message.runs, { ...retry, supersedes: id }];
        } else {
          message.runs = message.runs.map(item => item.id === id ? { ...item, cancelled: true } : item);
        }
        return;
      }
      case "list_bot_task_templates": return taskTemplates.get(scope.id) ?? [];
      case "save_bot_task_template": {
        writable(scope);
        const { expectedRevision, ...input } = payload.input as BotTaskTemplateInput;
        const rows = taskTemplates.get(scope.id) ?? [];
        const previous = rows.find(template => template.id === input.id);
        if (previous?.revision !== expectedRevision) throw new Error("模板版本已变化");
        if (input.sourceMessageId && !scopeEntries(scope).some(message => message.id === input.sourceMessageId)) throw new Error("原消息不在当前会话");
        const template = { ...input, revision: (previous?.revision ?? 0) + 1, updatedAt: tick() };
        taskTemplates.set(scope.id, [template, ...rows.filter(item => item.id !== input.id)]);
        return template;
      }
      case "delete_bot_task_template": {
        const rows = taskTemplates.get(scope.id) ?? [];
        if (rows.find(item => item.id === id)?.revision !== payload.expectedRevision) throw new Error("模板版本已变化");
        taskTemplates.set(scope.id, rows.filter(item => item.id !== id));
        return;
      }
      case "get_bot_report_settings": return settings;
      case "save_bot_report_settings":
        settings = structuredClone(payload.settings as BotReportSettings);
        return settings;
      case "list_bot_reports": {
        const rows = [...reports.values()].sort((a, b) => b.date.localeCompare(a.date));
        const unreadCount = rows.filter(row => !row.readAt).length;
        const eligible = rows.filter(row => !payload.beforeDate || row.date < String(payload.beforeDate));
        const limit = Number(payload.limit ?? 10);
        return { reports: eligible.slice(0, limit), unreadCount, hasMore: eligible.length > limit };
      }
      case "generate_bot_report": {
        const report = makeReport(tick());
        const previous = reports.get(report.date);
        if (JSON.stringify(previous?.entries) === JSON.stringify(report.entries)) report.readAt = previous?.readAt;
        reports.set(report.date, report);
        return report;
      }
      case "mark_bot_report_read": {
        const report = reports.get(String(payload.date));
        if (!report) throw new Error("找不到日报");
        if (report.generatedAt !== payload.generatedAt) throw new Error("日报已更新");
        report.readAt = tick();
        return report;
      }
      case "list_bot_routine_misses":
        return listMisses(id, Number(payload.offset ?? 0));
      case "resolve_bot_routine_miss": {
        const routine = routines.get(scope.id)?.find(item => item.id === id);
        const batch = recoveryBatches.get(id)?.find(item => item.id === payload.batchId);
        if (!routine || !batch) throw new Error("找不到漏跑计划");
        if (payload.confirmed !== true) throw new Error("请确认定时任务漏跑处理");
        if (!batch.pendingCount) return listMisses(id, 0);
        const at = tick();
        if (payload.action === "ignore") {
          batch.ignoredAt = at;
          batch.pendingAts = [];
        } else if (payload.action === "run" || payload.action === "runLatest") {
          writable(scope);
          const scheduledAt = Number(payload.scheduledAt);
          if (!batch.pendingAts.includes(scheduledAt)) throw new Error("计划已经处理");
          const text = "补跑每日发布检查";
          const messageId = nextId("routine-message");
          addMessage(scope, { id: messageId, text, createdAt: at, runs: [makeRun(scope, {
            id: nextId("routine-run"), member: "needs", request: text, at, status: "completed", text: "已补跑发布检查。",
          })] });
          batch.actions.unshift({ scheduledAt, resolvedAt: at, status: "dispatched", messageId });
          batch.pendingAts = batch.pendingAts.filter(value => value !== scheduledAt);
          if (payload.action === "runLatest" && batch.pendingAts.length) {
            batch.ignoredAt = at;
            batch.pendingAts = [];
          }
          const receipt: RoutineReceipt = { at, scheduledAt, manual: true, messageId, status: "dispatched" };
          routine.recent = [receipt, ...((routine.recent as RoutineReceipt[]) ?? [])];
        } else {
          throw new Error("未知的漏跑操作");
        }
        batch.pendingCount = batch.pendingAts.length;
        batch.status = batch.pendingCount ? "pending" : "resolved";
        routine.missedCount = listMisses(id, 0).pendingCount;
        return listMisses(id, 0);
      }
      default: throw new Error("未配置协作夹具命令 " + command);
    }
  }

  return {
    handles: (command: string) => commands.has(command),
    invoke: async (command: string, payload: Record<string, unknown>): Promise<unknown> => structuredClone(dispatch(command, payload)),
  };
}
