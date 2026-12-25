# CrewVela 基线

- 来源 https://github.com/token-hunter/CrewVela
- 引入版本 [fa20d4eb8c2039da1a840a640cd0d05fb40a30f4](https://github.com/token-hunter/CrewVela/tree/fa20d4eb8c2039da1a840a640cd0d05fb40a30f4)，2026-12-24。最初从该版本的源码压缩包开发，迁入 [ayacyann/AgentsChat](https://github.com/ayacyann/AgentsChat) 后以同一提交为基线，保留上游提交历史。
- 原始说明见 README.upstream.md。上游 CLI 入口保留在 src-tauri/src/crewvela_main.rs，原版库以 crewvela-legacy 特性隔离，仅用于后续迁移。
- 新前端入口 src/agents/main.tsx，桌面命令 src-tauri/src/workbuddy.rs 与 routes.rs。客户端适配器和代理自检位于 src-tauri/src/agents/。复用上游 React Markdown 渲染和 acp_job.rs 的 Windows 进程管理，不启用原版的配置迁移、语音服务和更新器。
- 受限桌面构建直接调用 Tauri CLI，使用 tsconfig.agents.json 检查当前入口。发布时请一并保留许可和资源声明。
- 0.5.0 增加独立的项目协作后端 `src-tauri/src/collaboration/`、桌面 UI `src/agents/projects/` 和 [主控规划技能](skills/agentschat-planner/SKILL.md)。角色、可读写范围与本机测试由宿主重新校验。
- 0.5.1 新增 `ModelPicker.tsx` 与 `SoloShortcuts.tsx`，在项目设置和侧栏复用 `OrderGrip.tsx`。Rust 的 `collaboration/order.rs` 按阶段、成员顺序及前置依赖调度。桌面入口使用新角色图标，详见[素材声明](ASSET_LICENSES.md)。
- 0.5.2 在 `src/agents/sessions.ts` 将席位与型号分离，保留旧版历史和已保存的选择。Magpie 目录及绑定只供手动选择。`src/agents/pool.ts` 管理已删除的自动通道。`AgentInstall.tsx` 与 `src-tauri/src/agents/install.rs` 共用编译时清单 `src/agents/installers.json`，为 21 种 CLI 提供手动指令和独立安装。主窗口标题栏同步深浅主题，默认使用 Claude 浅色，WorkBuddy 默认使用混元形象。
- 0.5.3 在 `src/agents/projects/Workflows.tsx` 和 `schema.ts` 维护工作流选择、顺序及会话版本，项目默认值独立保存。原生执行端支持测试失败后保留诊断报告。客户端目录解析集中在 `src-tauri/src/agents/catalog.rs`，`src/agents/ChannelChoices.tsx` 负责通道勾选、测试和临时单聊。
- 0.5.4 在项目模型池固定首位主控，统一成员排序和旧配置读取，保留历史任务编号。项目审批从 `workspace.rs` 向 `RunPanel.tsx` 传递文件相对路径、行号和固定原因，用于定位计划中的读写声明。
- 0.5.6 新增 `src-tauri/src/live.rs`、`generation.rs` 与 `src/agents/Monitor.tsx`，分开记录本机心跳、公开输出和已校验结果。Codex 使用隔离会话接收分段输出，原 Grok 本机转发逻辑迁移至 `agents/relay.rs` 并支持 DSH 和 Kimi Code。会话可手动停止，旧版因固定时限失败的项目可重新载入计划。
- 0.5.5 在 `src/agents/projects/recovery.ts` 与 `RecoverySheet.tsx` 处理历史分工和模型变更。Rust 的 `flow_restore_plan` 重新检查项目并建立待批准的清单。暂存只释放未执行计划的目录占用。输入框快捷键由 `src/agents/composer.ts` 统一处理。
