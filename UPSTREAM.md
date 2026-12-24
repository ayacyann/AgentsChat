# CrewVela 基线

- 来源 https://github.com/token-hunter/CrewVela
- 引入版本 [fa20d4eb8c2039da1a840a640cd0d05fb40a30f4](https://github.com/token-hunter/CrewVela/tree/fa20d4eb8c2039da1a840a640cd0d05fb40a30f4)，2026-12-24。最初从该版本的源码压缩包开发，迁入 [ayacyann/AgentsChat](https://github.com/ayacyann/AgentsChat) 后以同一提交为基线，保留上游提交历史。
- 原始说明见 README.upstream.md。上游 CLI 入口保留在 src-tauri/src/crewvela_main.rs，原版库以 crewvela-legacy 特性隔离，仅用于后续迁移。
- 新前端入口 src/agents/main.tsx，桌面命令 src-tauri/src/workbuddy.rs 与 routes.rs。客户端适配器和代理自检位于 src-tauri/src/agents/。复用上游 React Markdown 渲染和 acp_job.rs 的 Windows 进程管理，不启用原版的配置迁移、语音服务和更新器。
- 受限桌面构建直接调用 Tauri CLI，使用 tsconfig.agents.json 检查当前入口。发布时请一并保留许可和资源声明。
