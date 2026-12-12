// Self-contained so Playwright can install it before the production bundle runs.
// No local user profile, terminal, real project, account or external service is used.
export function installWorkspace({ size, delay, projects = 1, longLists = false, startStyle }) {
  if (startStyle) localStorage.setItem("crewvela-appearance", JSON.stringify({
    theme: "dark", accent: "clay", followSystem: false, rightSidebarStartStyle: startStyle,
  }));
  const project = { name: "示例仓库", path: "F:\\example\\CrewVela", id: "sample", createdAt: Date.now() - 3600000 };
  const allProjects = Array.from({ length: projects }, (_, i) =>
    i ? { ...project, name: "仓库 " + i, path: project.path + "-" + i, id: "sample-" + i } : project,
  );
  const chats = Array.from({ length: size }, (_, i) => ({
    id: "history-" + i,
    primary: "codex",
    title: "回归场景 " + (i + 1) + " · 代码审查和长历史列表",
    directory: allProjects[i % projects].path,
    updatedAt: Date.now() - i * 10000,
  }));
  const archive = chats.map((chat, i) => ({ ...chat, id: "archive-" + i, archivedAt: chat.updatedAt }));
  const turns = Array.from({ length: 150 }, (_, i) => ({
    id: "round-" + i,
    requestId: "req-" + i,
    mode: "reply",
    primary: "codex",
    status: "completed",
    text: "第 " + i + " 轮需求，核对项目目录和测试记录。",
    createdAt: Date.now() - (150 - i) * 10000,
    steps: [
      {
        id: "step-" + i,
        role: "reply",
        agent: "codex",
        status: "completed",
        hasChanges: false,
        text:
          "### 第 " +
          i +
          " 次回归结果\n\n相关模块均已核对，包括 **工作目录**、对话与附件。\n\n| 名称 | 结果 |\n| --- | --- |\n| 用例 | 通过 |\n\n- 检查 1\n- 检查 2\n\n```ts\nconst count = " +
          i +
          ";\n```",
      },
    ],
  }));
  const profiles = ["第一位", "第二位"].map((name, i) => ({
    id: "bot" + i,
    name,
    avatar: "review",
    instructions: "运行验证",
    directory: project.path,
    agent: "codex",
    permission: "codex_ask",
    skills: [],
    mcpServers: [],
  }));
  window.isTauri = true;
  let id = 0;
  window.unknownCommands = new Set();
  window.checkedProjects = 0;
  window.botActions = [];
  window.fileWrites = [];
  window.gitReads = { status: [], diff: [] };
  window.fontReads = 0;
  window.skillReads = 0;
  const services = Array.from({ length: longLists ? 300 : 6 }, (_, i) => ({
    id: "fixture-" + i, revision: "1",
    config: {
      name: "本地服务 " + i, key: "fixture-" + i, transport: i % 2 ? "http" : "stdio",
      command: i % 2 ? null : "fixture", args: [], url: i % 2 ? "https://example.invalid" : null,
      bearerTokenEnv: null, envRefs: {}, enabled: true, agents: ["codex"],
    },
    statuses: { codex: { state: "loaded", tools: 3 } },
  }));
  const now = Date.now();
  const plans = Array.from({ length: longLists ? 500 : 0 }, (_, i) => ({
    id: "plan-" + i, name: "例行检查 " + i, enabled: true, trigger: { kind: "daily", hour: i % 24, minute: i % 60 },
    action: { kind: "run_agent", runtimeKind: "codex", cwd: project.path, prompt: "检查结果" },
    maxRuns: null, runCount: 20, maxConsecutiveFailures: 3, consecutiveFailures: 0,
    createdAt: now, lastRunAt: now, nextRunAt: now + 60000 * i, requestReceipts: {},
    recentRuns: Array.from({ length: 20 }, (_, j) => ({
      id: "run-" + i + "-" + j, at: now - (20 - j) * 60000, ok: true,
      stage: i === 1 && j === 19 ? "unconfirmed" : "completed",
      detail: "终端执行记录 " + j, origin: "schedule", targets: [],
    })),
  }));
  let notifications = Array.from({ length: longLists ? 1000 : 0 }, (_, i) => ({
    id: "note-" + i, title: "检查通知 " + i, body: "通知内容 " + i,
    createdAt: now - i * 60000, category: i % 2 ? "task" : "intervention", read: false,
  }));
  const writeText = async text => { window.fixtureCopy = text; };
  Object.defineProperty(navigator, "clipboard", { value: { writeText } });
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => ++id,
    unregisterCallback() {},
    convertFileSrc: (s) => s,
    async invoke(command, args) {
      switch (command) {
        case "app_check_update":
          if (args && Object.keys(args).length) throw new Error("Unexpected update check payload");
          return { status: "current", currentVersion: "0.1.21" };
        case "app_data_directory":
          return "F:/example/app-data";
        case "terminal_fonts_list":
          window.fontReads++;
          return Array.from({ length: 1200 }, (_, i) => ({
            family: "Fixture" + i, aliases: ["字体" + i], monospace: i % 2 === 0,
          }));
        case "plugin:clipboard-manager|write_text":
          return writeText(args.text);
        case "plugin:event|listen":
          return ++id;
        case "plugin:notification|register_listener":
        case "set_interface_language":
          return null;
        case "notification_overlay_current":
          return null;
        case "notification_overlay_ready":
          window.readyNotice = args.revision;
          return;
        case "focus_main_from_notification":
          return new Promise(resolve => { window.finishFocus = resolve; });
        case "close_notification_overlay":
          window.closedNotice = args.revision;
          return;
        case "automation_tick":
        case "bots_tick":
          return null;
        case "plugin:event|unlisten":
        case "app_update_ready":
        case "test_profile_info":
        case "set_native_language":
          return null;
        case "plugin:window|is_fullscreen":
        case "plugin:window|is_maximized":
          return false;
        case "list_projects":
          return allProjects;
        case "get_runtime_preferences":
          return { disabledRuntimes: [] };
        case "session_usages":
        case "local_project_service_statuses":
          return {};
        case "general_settings_get":
          return {
            settings: {
              httpProxy: "",
              httpNoProxy: "",
              httpCaCertPath: "",
              closeToTray: true,
              keepAwake: true,
              terminalFontFamily: "",
              terminalFontSize: 12,
              webview2HardwareAcceleration: true,
            },
          };
        case "roundtable_list":
          return structuredClone(args?.includeArchived ? [...chats, ...archive] : chats);
        case "edit_local_project":
          await new Promise((r) => setTimeout(r, delay));
          window.checkedProjects++;
          return { ...project, lastOpenedAt: Date.now() };
        case "list_sessions":
        case "list_archived_sessions":
        case "list_approval_cards":
        case "session_snapshot":
        case "list_launch_presets":
        case "terminal_handoff_list":
        case "roundtable_status":
        case "session_telemetry":
          return [];
        case "list_automations":
          return structuredClone(plans);
        case "skill_center_snapshot": {
          window.skillReads++;
          const runtimes = ["claude_code", "codex", "kimi_code", "pi", "opencode", "zcode_cli"].map(runtime => ({
            runtime, label: runtime, projectRoot: ".skills", globalRoot: "F:/example/" + runtime,
            discoveryRoots: [], installed: true, recursiveScan: false,
          }));
          const assets = Array.from({ length: 1000 }, (_, i) => ({
            id: "skill-" + i, name: "skill-" + i, sourceType: "local", centralPath: "F:/example/skills/" + i,
            fileCount: 2, scriptCount: 0, description: "项目回归 " + i, trustState: "trusted", riskSummary: [],
            contentHash: "local-" + i, updatedAt: now,
          }));
          const deployments = assets.flatMap(asset => runtimes.slice(0, 3).map(({ runtime }) => ({
            id: asset.id + "-" + runtime, skillId: asset.id, runtime, scope: "global", mode: "copy",
            status: "synced", targetPath: "F:/example/" + runtime + "/" + asset.id, updatedAt: now,
          })));
          return { assets, deployments, runtimes, skillSets: [] };
        }
        case "skill_center_preview":
          await new Promise(resolve => setTimeout(resolve, delay));
          return { skillId: args.skillId, skillMd: "# " + args.skillId,
            files: [{ path: "SKILL.md", size: 100 }, { path: "empty.ts", size: 0 }] };
        case "skill_center_read_file":
          if (args.relativePath !== "empty.ts") throw Error("Unexpected preview file");
          return "";
        case "skill_center_update_checks":
          return Array.from({ length: 1000 }, (_, i) => ({
            id: "check-" + i, skillId: "skill-" + i, status: "up_to_date", checkedAt: now, message: "来自模拟的版本记录",
            baseHash: "local-" + i, changes: [], omittedFiles: 0, candidate: null,
          }));
        case "skill_center_versions":
        case "skill_center_market_repositories":
          return [];
        case "skill_center_market_browse":
          return {
            errors: [],
            skills: Array.from({ length: 600 }, (_, i) => ({
              key: "market-" + i, name: "market-" + i, description: "模拟技能 " + i,
              repositoryLabel: "fixtures/skills", repositoryId: "sample", sourceType: "market",
              installedAssetId: i === 599 ? "skill-599" : null, sourceUrl: "https://example.invalid",
              readmeUrl: "https://example.invalid", branch: "main", subpath: "sample-" + i,
            })),
          };
        case "acknowledge_automation_run": {
          const plan = plans.find(item => item.id === args.id);
          const run = plan?.recentRuns.find(item => item.id === args.runId);
          if (!args.confirmed || run?.stage !== "unconfirmed") throw Error("Unmatched acknowledgement");
          run.stage = "acknowledged";
          window.reviewedRun = run.id;
          return structuredClone(plans);
        }
        case "notification_history_list": {
          const snapshot = structuredClone(notifications);
          if (window.delayHistory) {
            window.delayHistory = false;
            await new Promise(resolve => { window.releaseHistory = resolve; });
          }
          return snapshot;
        }
        case "notification_history_mark_all_read":
          notifications = notifications.map(item => ({ ...item, read: true }));
          return structuredClone(notifications);
        case "notification_history_clear":
          await new Promise(resolve => setTimeout(resolve, 240));
          notifications = [];
          return;
        case "git_settings_get":
          return { branchPrefix: "test/", compareStrategy: "repository_default", pullStrategy: "ff_only", commitInstruction: "" };
        case "git_settings_save":
          return args.settings;
        case "worktree_overview":
          return {
            root: "F:/example/worktrees",
            entries: Array.from({ length: longLists ? 300 : 1 }, (_, i) => ({
              sessionId: "sample" + i, title: "独立工作树 " + i, project: project.name, repoRoot: project.path,
              path: "F:/example/worktrees/sample" + (i || ""), cwd: "F:/example/worktrees/sample" + (i || ""), branch: "test/sample" + i,
              baseRef: "main", runtime: "codex", archived: false, present: true, blocked: null,
            })),
          };
        case "agent_diagnostic_incidents":
          return {
            incidents: [{ agent: "codex", surface: "terminal", kind: "process_exited", at: Date.now(), exitCode: 7 }],
            roundtableUnavailable: false,
          };
        case "agent_diagnostic_cli_status":
          return [
            { agent: "claude_code", installed: true, version: "2.1.325", source: "local" },
            { agent: "codex", installed: true, version: "0.171.0", source: "managed" },
            { agent: "antigravity", installed: false, version: null, source: null },
          ];
        case "browser_control_get":
          return {
            settings: { enabled: true, browser: "auto", customPath: "", headless: false, preferPanel: true },
            resolvedBrowser: "Chrome", engine: "Playwright", panel: "内置面板已就绪", warning: null,
          };
        case "roundtable_mcp_list":
          return structuredClone(services);
        case "roundtable_mcp_save": {
          const service = services.find(row => row.id === args.id && row.revision === args.revision);
          service.config = args.config;
          service.revision = String(Number(service.revision) + 1);
          return;
        }
        case "roundtable_mcp_probe":
          return { ok: true, tools: 3, state: "loaded" };
        case "git_branches":
          return [{ name: "main", remote: false }];
        case "git_status":
          window.gitReads.status.push(args.cwd);
          return {
            cwd: args.cwd, repoRoot: args.cwd, branch: "main", upstream: null,
            ahead: 0, behind: 0, mergeInProgress: false, compareBase: null, committedEntries: [],
            entries: Array.from({ length: 2000 }, (_, i) => ({
              path: "src/changed-" + i + ".ts", status: ".M", staged: false, unstaged: true,
              untracked: false, conflicted: false, additions: 5, deletions: 3,
            })),
          };
        case "git_diff":
          window.gitReads.diff.push(args.path);
          return [
            "diff --git a/" + args.path + " b/" + args.path, "--- a/" + args.path, "+++ b/" + args.path,
            "@@ -1,5000 +1,5000 @@",
            ...Array.from({ length: 10000 }, (_, i) => (i % 2 ? "+" : "-") + "const row" + i + " = " + i + ";"),
          ].join("\n");
        case "workspace_list_directory":
          return Array.from({ length: 3000 }, (_, i) => ({
            name: "entry" + i + ".ts",
            relativePath: "entry" + i + ".ts",
            extension: "ts",
            size: 247000,
            directory: false,
            modifiedAt: 1,
          }));
        case "workspace_read_text":
          if (args.relativePath === "entry1.ts") return "const secondFile = true;";
          window.sourceText ??= Array.from(
            { length: 8000 },
            (_, i) => "const test" + i + ' = "value ' + i + '"; // 应当按需加载完整高亮',
          ).join("\n");
          return window.sourceText;
        case "workspace_write_text":
          return new Promise((resolve, reject) => window.fileWrites.push({ args, resolve, reject }));
        case "workspace_search_files":
          return [
            { name: "entry2788.ts", relativePath: "entry2788.ts", extension: "ts", size: 247000, directory: false },
          ];
        case "workspace_quick_open":
          return {
            entries: [
              { name: "entry2788.ts", relativePath: "entry2788.ts", extension: "ts", size: 247000, directory: false },
            ],
            truncated: false,
          };
        case "roundtable_thread": {
          await new Promise((r) => setTimeout(r, 10));
          return {
            ...chats.find((c) => c.id === args.threadId),
            rounds: turns.map((turn) => ({ ...structuredClone(turn), id: args.threadId + "-" + turn.id })),
            queue: [],
            members: ["codex"],
          };
        }
        case "list_bot_reports":
          return { reports: [], unreadCount: 0, hasMore: false };
        case "list_bot_group_tasks":
          return [];
        case "list_bot_workspace":
          return {
            profiles,
            groups: [],
            templates: [],
            settings: { defaultAgent: "codex", autoAssignNewGroups: false },
            builtInSkills: [],
          };
        case "list_bot_inbox":
          return { tasks: [], github: [] };
        case "list_bot_suggestions":
          return [];
        case "roundtable_skills":
          return [];
        case "roundtable_telemetry":
        case "project_memory_status":
          return null;
        case "chat_voice_start":
          if (window.capture) throw Error("Voice session already active");
          return new Promise((resolve, reject) => {
            window.capture = { id: args.id, resolve, reject };
            args.onReady.onmessage(null);
          });
        case "chat_voice_control":
          if (window.capture?.id !== args.id) throw Error("Unknown voice session");
          if (args.cancel) {
            window.capture.reject("cancelled");
            window.capture = undefined;
          }
          return;
        case "list_bot_cli_jobs":
          return [];
        case "list_bot_routines":
          return [];
        case "send_bot_message":
        case "change_bot_run":
          return new Promise((resolve, reject) => window.botActions.push({ command, args, resolve, reject }));
        case "load_bot_conversation":
          return turns.map((round, i) => ({
            id: args.scope.id + "-" + i,
            text: round.text,
            createdAt: round.createdAt,
            runs: [
              {
                id: round.id,
                botId: args.scope.id,
                botName: "审查",
                threadId: "history-1",
                round: structuredClone(round),
                cancelled: i === turns.length - 1,
              },
            ],
          }));
        default:
          window.unknownCommands.add(command);
          throw new Error("Fixture does not implement " + command);
      }
    },
  };
}
