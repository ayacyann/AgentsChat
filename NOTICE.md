# AgentsChat 0.5.6 · 开发预览版声明

0.5.6 新增可配置的心跳、无新输出提醒、按任务查看公开输出和手动停止。CLI 与直连生成取消固定总时限。更新使用现有依赖、图标及各客户端公开接口，未随包分发任何 CLI 或模型。

0.5.5 支持暂存、恢复未执行的项目计划，以及在保留原记录的情况下重新执行已中断的清单。单聊、普通协作和项目目标使用相同的换行快捷键。此次修改没有引入新的第三方依赖或图标。

0.5.4 将项目主控锁定在首位，统一设置页与右侧模型池的排序，并在批准前提供不含文件正文的拦截原因和任务定位。未引入新依赖或图标。

0.5.3 新增按会话独立保存的工作流、侧栏切换和排序、程序与游戏测试、HTML 游戏与视频制作。改进 CLI 登录与模型目录检查，合并通道选择、测试和单聊操作。默认使用 Claude 浅色。WorkBuddy 客户端使用本身标识，其默认模型使用混元头像。角色图标、默认头像、参考素材和客户端标识的来源见[素材声明](ASSET_LICENSES.md)。

本程序基于 [CrewVela](https://github.com/token-hunter/CrewVela) 开发。Copyright (c) 2026 CrewVela contributors。上游完整 MIT 文本见 LICENSE。第三方组件和随附声明见 THIRD_PARTY_NOTICES.md 与 THIRD_PARTY_NOTICES 目录。

本版本使用独立的桌面入口、名称、应用 ID、应用图标、WebView 数据和配置。保留 React、Tauri 工程、Markdown 渲染组件和 Windows 进程组管理。新增 21 种 CLI 适配、API 直连、Magpie 代理与登录检查、模型池、文本协作、凭据管理和模型形象。原版工作区服务和更新器未在此入口注册。0.5.0 新增按目录协作、主控规划、并行调度、变更预览、分级权限、本地测试、PPTX 导出和深浅主题。随包提供的规划技能源文件见 [SKILL.md](skills/agentschat-planner/SKILL.md)。

本版通过客户端的公开命令、配置和本机网关接口互操作。CLI、Magpie、运行时和订阅均由本机独立提供，不随本发布包分发。各项目保留各自的许可、商标和服务条款。接入方式和测试版本见 [Agent 接入指南](AGENT_GUIDE.md)。本机另行构建的 ZCode CLI 保留该项目的版权及许可文件。

模型标识由 [Lobe Icons](https://github.com/lobehub/lobe-icons) 提供，使用 @lobehub/icons-static-svg 1.107.0，MIT 声明见 THIRD_PARTY_NOTICES/lobe-icons-LICENSE。图标用于标示模型家族，相关商标归相应权利人所有。人物插画与商标的来源和使用边界见 ASSET_LICENSES.md。模型形象不代表官方合作、认证或模型可用性。

本地预览版未签名。真实模型使用遵循各供应商的服务条款。公开发行前须复核本版本依赖、商标及插画授权，不将上游代码许可推及单独授权的资源。
