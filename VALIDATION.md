# AgentsChat 0.5.2 本机验证记录

**测试环境**　2026 年 12 月 24 日，Windows x64、WebView2、Tauri、Rust MSVC、Node 24，本机 Magpie。测试使用合成消息。没有将项目源码作为推理输入。客户端、版本和协议详见 [Agent 接入与代理检查](AGENT_GUIDE.md)。

## 0.5.2 空模型池、头像、安装和主题

### 从空配置实测 Magpie 协作

1. 在独立的 WebView2 数据目录打开本版 EXE。启动与复检均识别到 21 个本机 CLI，Magpie 返回 9 个明确型号和 3 个绑定。[空配置示例](docs/agentschat/screenshots/agent-empty.png)展示相同初始状态，普通协作 0/2，单聊无常用模型。检测结果不会自动变成已选成员。
2. 手动勾选 Codex 的 Astra 和 Sol，手动选中 Antigravity 的绑定并加入模型池。再分别为 [WorkBuddy](docs/agentschat/screenshots/agent-workbuddy.png) 加入 DeepSeek V4.1 Flash，为 ZCode 加入 GLM 5.3 Flash。前两种客户端只验证选择流程。本轮推理只用了后两种客户端。
3. 本机 Magpie 上的[真实协作记录](docs/agentschat/screenshots/agent-pair.png)使用合成算术题。起草、独立审查、定稿分别耗时 12.7 秒、12.4 秒、12.1 秒。结果为 18 − 7 + 3 = 14。重载后核对了 3 条回复和 2 个席位。
4. 另用模拟网关分别覆盖离线、空目录、目录仅包含其他供应商，且无本机 CLI 的情况。单聊、项目池和协作席位没有注入示例模型。旧版空白会话移除预置项，历史回复保留。用户加入的通道可以再次选择，复检不会产生快捷项。

### 设置和安装

- [默认项与代理删除](docs/agentschat/screenshots/agent-remove.png)覆盖默认通道、手动添加的代理、本机目录型号、项目成员和阶段绑定、取消操作、密钥删除失败回滚、网关端口变化、复检、重载、恢复和重新加入。Windows 发布版复核了删除本机默认项后重载与恢复。
- [头像对比](docs/agentschat/screenshots/agent-avatars.png)覆盖已固定的 WorkBuddy 从首次绘制、延迟检测到手动复检的头像来源，核对混元图片和指定型号。未知型号及加载失败时显示应用图标。另检测 16 个形象、7 种显示尺寸。
- 新配置默认 Claude 浅色。测试覆盖 40 种选择的深浅模式、极端自定义颜色及偏好保存，最低文字对比度 4.73。发布版验证 WebView 和原生标题栏随主题切换及恢复默认。
- 在 820 和 1440 像素宽度检查 21 个 CLI 的[安装卡片](docs/agentschat/screenshots/agent-install.png)、命令复制、来源、确认、取消及失败恢复。桌面端通过专用测试进程覆盖 Kimi 的无效路径保护。安装器联网实测分批在临时目录执行，21 个客户端均成功安装，并在移动到测试目标位置后通过 `--version`。没有覆盖已有客户端。安装通过不能证明所有客户端都已登录或可推理。
- 在隔离的本地模拟服务和真实 EXE 上，从空配置手动加入模型后复测同组顺序、跨组并行、最多四成员并行、目录权限、文件冲突、测试及验收、断线、取消与 PPTX 输出。该组不消耗供应商额度。

## 0.5.1 应用图标、单聊与项目排序

### 发布版真实协作

在 Windows x64 的 0.5.1 EXE 使用本机 Magpie，通过 WorkBuddy 的两个直连模型完成一次[有序开发与验收](docs/agentschat/screenshots/project-ordered.png)。只使用随包的合成算术样例和一份禁止访问的标记文件。

1. 保留 DeepSeek V4.1 Flash 为主控。给两名成员填写「开发」组，直接在右侧把 GLM 5.3 Flash 拖到第一位。将它临时改为只读，打开管理页核对顺序组和权限，再在右侧恢复完全权限。
2. 授权后核对主控仍为 DeepSeek，成员列表已锁定。主控把加法分给 GLM、倍增分给自己。两项任务没有前置依赖，账号和项目并发上限均为 2。
3. GLM 先完成 `src/add.mjs`，DeepSeek 随后完成 `src/scale.mjs`。用宿主记录的起止时间核实没有重叠。共 5 项任务、6 次模型请求、并发峰值 1，约 50 秒。两份候选实现均先通过内容白名单检查，再在副本中运行 Node 的加法、倍增和组合测试，3 项全过。GLM 参与审查，DeepSeek 验收。最终确认前原目录没有新增实现，确认写入后重新加载成功。

### 模拟服务与本机检查

| 目标 | 验证结果 |
|---|---|
| 应用图标 | 从 Windows EXE 提取图标并目视核对，16、24、32、48、64、256 像素的六段 ICO 图像数据均在 EXE 内。网页图标入口和侧栏的 128 像素图片正常加载。见[图标和声明](ASSET_LICENSES.md) |
| [单聊](docs/agentschat/screenshots/project-solo.png)和[添加成员](docs/agentschat/screenshots/project-channels.png) | 自动测试覆盖四种来源、组合搜索、空结果、仅看可用和 WorkBuddy 图标。独立模拟服务从桌面版收到所选自定义模型的单聊请求 |
| [项目设置](docs/agentschat/screenshots/project-members.png)和[右侧面板](docs/agentschat/screenshots/project-sorted.png) | 在 1440×940、1100×720、820×560 三种窗口里核对鼠标拖动、键盘移动、取消、保存、主控与阶段绑定、权限上限和项目间隔离 |
| 调度顺序 | 本机模拟服务故意让计划中的任务排列与成员位置相反。显式分组、相同专长、全员串行三种情况下，服务均先收到前位请求，再收到后位请求，峰值 1。独立并行模式峰值 2，另一个四成员样例峰值 4。验证了反向依赖、同一文件冲突和外部修改保护 |
| 回归测试 | Rust 26 项通过，默认跳过两项需额外环境或真实调用的测试。40 组深浅配色、头像布局、工作流、代理状态、凭据隔离和文本协作测试通过。本机发现 21 个 CLI，发现客户端不代表逐个通过真实推理 |

## 0.5.0 项目协作

以下测试区分真实供应商、受控的本机模型服务和本地测试进程。所有文件操作都针对新建的测试目录。操作路径见[项目协作指南](PROJECT_GUIDE.md)。

### 真实 Magpie 与 WorkBuddy

- 使用 `workbuddy/deepseek-v4.1-flash` 和 `workbuddy/glm-5.3-flash` 两条明确的 Magpie 直连模型通道。项目并发 2，同一账号组允许两个不同模型。未向模型提供真实仓库代码、聊天历史或 API 密钥。
- 后端联调中，主控拆分两项独立读取与写入。模型分别按测试说明生成分数文件。本机 Node 测试验证两数之和为 42，再经过审查和验收。调用 6 次，并发峰值 2。
- Windows 桌面版首次完整实测中，DeepSeek 主控选择 GLM 实现 `src/add.mjs`，自己实现 `src/scale.mjs`。两项任务的开始和结束时间实际重叠。批准执行前与验收前检查原目录没有生成这两个文件。副本运行 3 项 Node 测试，加法、加倍与组合运算全部通过。主控汇总后核对差异并确认写入，重载成功。耗时约 41 秒，含 5 项任务、6 次模型请求。
- 发布 EXE 再次使用随包算术样例，仅给出交付文件和验收要求，未在目标中指定分工或并行方式。主控自行安排 GLM 实现加法、DeepSeek 实现倍增，两个任务各写一个文件。5 项任务、6 次请求，实际并发峰值 2，耗时约 72 秒，3 项测试全部通过。验收写入后再次核对两份说明、原始测试和禁止访问的样例文件，内容均未改变。本次 GLM 也承担审查，如需完全独立的第三方审查，可固定另一位只读成员。
- PPT 实测从提纲、制稿、文件检查、审阅到验收共 5 项任务，6 次模型请求，约 77 秒。生成了 5 页中文《代码评审》演示文稿，涵盖分派、保护文件、验证与验收。独立检查 19 个文件部件、内部关系、16∶9 画幅与形状边界，用 python-pptx 改写标题并重新打开成功。未在桌面版 PowerPoint 中检查排版。
- 真实算术样例的自动化测试只会执行核对过的算术函数与已知测试，遇到意外代码会在运行前停止。不同时间和账号的分工、用时、响应和可用配额可能变化。

### 独立本地复测

| 项目 | 检查结果 |
|---|---|
| 主题 | 对 40 个配色选项逐一切换深色和浅色，额外检查 5 种极端自选颜色。所测 9 类前景与背景组合最低对比度 4.73∶1。覆盖跟随系统、取消预览、恢复默认、快速切换与重载 |
| 界面 | 820 × 560、1100 × 720、1440 × 910。验证工作流编辑、文件夹折叠、草稿切换与恢复、成员权限和项目偏好 |
| 工作流 | 本机模拟服务覆盖程序、论文、游戏、PPT、只读走查、通用协作。自定义模板使用 4 个模拟模型同时生成 4 个独立文件，峰值 4，阶段绑定生效。相同账号上限为 1 时按序执行 |
| 文件保护 | 同一目录互斥、父子目录互斥、同路径大小写别名串行、跨任务读写顺序、只读覆盖与禁止访问拦截、外部改动阻止提交、重复审批版本检查 |
| 生命周期 | 暂停与恢复、停止、确认前返回、审查退回后修订一次并重新检查、二次确认写入、重载。论文测试后新写的正文明确标为未复验 |
| 审查决定 | 实测有模型省略通过标记，已加强输出要求。模拟连续两次省略后补交正确决定可继续，持续缺失则停止，不能直接验收 |
| 目录断连 | 模拟 Magpie 模型目录单次断连，重查恢复后只发出一次规划请求。连续两次断连时停止，未发出推理请求 |
| 本机运行 | 静态 JSON 错误、冲突标记和 Node 空测试不算通过。Node 正反例、Python unittest、npm 离线脚本、Cargo 离线单测均在临时副本中实际运行 |
| 演示文件 | 本机模拟内容导出 3 页 PPTX，独立解析 ZIP、XML、关系、页面比例与形状边界。用 python-pptx 修改文本后另存并重新打开成功 |

界面示例包括[Claude 浅色项目页](docs/agentschat/screenshots/project-overview.png)、[浅色主题选择](docs/agentschat/screenshots/project-theme.png)和[双模型验收界面](docs/agentschat/screenshots/project-board.png)。界面示例中的客户端和项目名称可使用测试数据。

### 复测命令

先运行 `npm run build` 和 `./scripts/build-agentschat.ps1`。桌面测试默认使用 `release/AgentsChat.exe`，通过独立的 WebView2 用户目录运行。关闭调试程序时测试脚本仅结束自己启动的进程。

| 命令 | 用途 |
|---|---|
| `npm run test:project-ui` | 在 Edge 中测试工作流、权限、主题、草稿与界面宽度 |
| `npm run test:model-picker` | 模拟客户端目录，检查选择器、单聊快捷项、拖动排序、权限和保存 |
| `npm run test:project-desktop -- --sequenced` | 本机模拟服务核对单聊实际通道和拖动后的成员执行次序 |
| `npm run test:project-desktop -- --live --sequenced` | **真实请求**。在 EXE 中拖动 GLM 到第一位并验证同组依次开发、测试、审查和验收 |
| `npm run test:project-desktop` | 使用独立的本地模型模拟服务，验证真实桌面命令、并发、修订、拒绝与应用 |
| `npm run test:project-deck` | 在临时项目下导出 3 页演示文稿 |
| `python tests/project-slides.py <生成的文件> --pages 3` | 可选的独立校验，需要 python-pptx。文件保留在测试输出指明的临时目录 |
| `cargo test --release --features custom-protocol --manifest-path src-tauri/Cargo.toml --bin crewvela local_test_runners -- --ignored --nocapture` | Python、npm、Cargo 本地工具链单独验证 |
| `npm run test:project-desktop -- --live` | **真实请求**。通过 Magpie 编写两份模块、运行 Node、审查与验收 |
| `npm run test:project-desktop -- --live --auto` | **真实请求**。仅在目标中列出交付文件和验收要求，不指定成员或并发方式，额外检查主控是否自行拆分并行任务 |
| `npm run test:project-deck -- --live` | **真实请求**。生成一份 5 页中文演示文稿 |
| `cargo test --release --features custom-protocol --manifest-path src-tauri/Cargo.toml --bin crewvela magpie_live_project -- --ignored --nocapture` | **真实请求**。验证独立文件读写、合并检查、审查与验收 |

## 0.4.0 代理与登录基线

以下是原有通道的独立验证记录。过往在线验证不保证所有客户端在当前账号或版本仍可使用。

| 检查 | 结果 |
|---|---|
| 启动和全局复检 | 桌面程序两次均显示 21 / 21 个客户端，21 个图标均能解码。执行方式另含 API 直连 |
| 账号与代理分离 | Codex 查询到 9 个本机模型，可批量加入 `gpt-6.3-astra` 和 `gpt-6.1-sol`。Antigravity 原生 CLI 要求 Google 登录，同一客户端选择 Magpie 后可收到正确短码 |
| 单个复检 | 只重新调用对应 CLI 的版本和状态检查，同时刷新网关和系统凭据。测试页面记录了调用次数，复检没有发出聊天请求 |
| 指定模型 | 此轮网关目录中有 4 个明确可选的完整 ID，另有自动别名。3 个客户端绑定均可解析，实际短码调用 3 / 3 通过 |
| Antigravity | `gemini-2/gemini-4-hydrogen`。配置页测试短码返回正确，耗时 5.6 秒 |
| Claude Code | `happyapi-claude/claude-opus-5-5`，真实网关对话通过 |
| DSH | `auto/deepseek-v4.1-flash` 的归属对应 `workbuddy/deepseek-v4.1-flash`。调度发送后者，真实调用通过 |
| 代理异常 | 本机临时网关覆盖端口变化、HTTP 401、目录格式错误、空目录、伪造归属、过期绑定、服务关闭、系统凭据创建和删除。客户端配置样例验证 Codex 两种路由、DSH、Claude、Antigravity、Grok 和 WorkBuddy 的地址或模型不一致 |
| Grok Build | 临时网关只收到指定模型的 1 次正文请求，多余的标题与摘要均未转发。返回错误模型名时拒绝。另用 Magpie 的 GLM 5.3 Flash 成功完成真实对话 |
| 客户端覆盖 | 开发与发布验证累计 15 种不同的 CLI 通过真实代理消息测试。TRAE、Qoder、百度 Zulu、Cursor、Kiro、Perplexity 已检查到需登录，未验证登录后对话 |

目录会随用户配置及服务状态变化。此前可用的 `happyapi-gpt/gpt-6.1-sol` 在一次真实代理调用中通过。最后一次检查时该路由已不在目录，Codex 混合协作使用本机账号。不能由模型 ID、显示名、短码或网关自述独立证明第三方模型权重。

## 发布版界面验收

- [Codex 多选](docs/agentschat/screenshots/agent-catalog.png)展示从同一账号选择 Astra 和 Sol。
- [代理识别](docs/agentschat/screenshots/agent-google.png)和[实测状态](docs/agentschat/screenshots/agent-verified.png)展示 Antigravity 的本机账号和代理分别检查。
- [WorkBuddy 配置](docs/agentschat/screenshots/agent-workbuddy.png)展示模型、执行客户端与供应商的关系。
- [Codex 和 Antigravity](docs/agentschat/screenshots/agent-pair-google.png)完成起草、审查、定稿。Sol 起草，Gemini Hydrogen 审查，Sol 定稿，计算结果为 12 − 5 + 2 = 9。复检及还原会话后，3 条回复与 2 个席位均保留。
- [WorkBuddy 和 ZCode](docs/agentschat/screenshots/agent-pair.png)完成起草、审查、定稿。DeepSeek V4.1 Flash 起草和定稿，GLM 5.3 Flash 独立审查。计算结果为 18 − 7 + 3 = 14。重载后核对 3 条回复与 2 个席位，结果一致。

## 可重复执行的验证

在项目根目录使用 PowerShell。真实联调命令只在明确允许消耗供应商额度时运行。界面测试使用独立 WebView2 数据目录，不导入用户聊天历史。

| 命令 | 覆盖范围 |
|---|---|
| `npm run build` | TypeScript 和生产前端构建 |
| `npm run test:workbuddy` | 9 项 · 固定供应商、完整答复、两种起草顺序、取消、错误中止、多审查席隔离和人物映射 |
| `npm run test:agents` | 7 项通道和旧会话迁移判断，另在 820、1440 像素宽度模拟完整界面，验证登录、代理切换和旧会话保护、凭据缺失、批量选模、测试消息隔离、同 CLI 多模型协作与重载 |
| `npm run test:provider-control` | 空配置、代理选择、删除和恢复、头像、主题及 21 款 CLI 的安装界面 |
| `npm run test:desktop-controls` | 隔离的 Windows 发布版，检查主题、默认池、头像、删除恢复与安装保护 |
| `npm run test:desktop-flow -- --live` | **真实请求** · 空配置手动添加 WorkBuddy 和 ZCode，三步协作和重载 |
| `npm run test:portraits` | 820、1280 像素窗口中的 16 个形象与七种尺寸 |
| `cargo test --release --features custom-protocol --manifest-path src-tauri/Cargo.toml --bin crewvela` | 0.5.2 默认通过 29 项。3 个需要外部环境的用例默认跳过，其中安装实测另行分批执行 |
| `npm run test:desktop-agents` | 启动发布版，查看客户端检测和网关绑定。默认不发送消息 |
| `npm run test:proxy` | 本机临时测试服务和测试凭据，未配置上游。已安装 Grok 时同时运行真实 Grok 进程 |
| `npm run test:desktop-flow` | 本机界面启动、复检、模型选择，默认不推理。完整场景依赖本机客户端和相应的模型目录 |
| `npm run test:desktop-agents -- --fast --bindings` | **真实请求** · 逐一检查当前解析成功的 Magpie 绑定 |
| `npm run test:desktop-flow -- --live --google --check` | **真实请求** · Codex 本机和 Antigravity 代理短码、三步协作及重载 |
| `npm run test:desktop-flow -- --live --check` | **真实请求** · WorkBuddy 的 DeepSeek 和 ZCode 的 GLM |
| `npm run test:workbuddy:live` | **真实请求** · WorkBuddy 两模型各两轮对话和三步接力 |

## 较早版本的基线

| 检查 | 观察结果 |
|---|---|
| WorkBuddy 目录 | GET /v1/models 可用。匹配 workbuddy/deepseek-v4.1-flash 和 workbuddy/glm-5.3-flash，排除自动路由 |
| 两轮对话 | 分别记住 151 和 131，在下一条只提到加七时回复 158 和 138 |
| 双模型接力 | DeepSeek 写出 123，GLM 得到 253，DeepSeek 定稿保留两个数字 |
| 反向分工 | GLM 起草待办清单验收用例，DeepSeek 审查，GLM 修订。Web 版重载保留三条回复 |
| 桌面混合执行 | DSH 通过 Magpie 调用 DeepSeek，GLM 直连复核 347 加 31，DSH 定稿为 378。另测加入第二个独立审查席（DeepSeek 直连）后生成 4 条回复 |
| Claude Code | 使用真实本机 CLI，临时本地模拟 Anthropic Messages 服务验证指定 model、x-api-key 和流式事件。收到 CLAUDE_LOCAL_TEST_OK。该基线使用模拟服务，0.4 另有真实 Claude 代理验证 |
| 系统凭据 | 测试凭据写入、子进程调用与清理成功。未导入其他客户端账号 |
| 单元测试 | npm run test:workbuddy，共 9 项。覆盖通道限制、模型替换、异常中止、取消、交接顺序、五审查席隔离和家族识别 |

## 原画与头像回归记录

在独立 WebView2 配置中启动发布版，验证 16 张头像及 16 个品牌角标均解码成功。切换「查看原画」和「返回圆形头像」后，核对 GLM 角标的 SVG 标题为 Z.ai。修改模型显示名和形象后重新加载，两个选项都能保留。

在 Edge 中运行 `npm run test:portraits -- --preview`，使用模拟桌面接口检查 820 和 1280 像素宽的布局。两种布局都覆盖 20、28、36、46、50、64、76 像素七种头像尺寸。16 个角标名称与模型家族匹配，角标位于右上外沿。切到原画后角标隐藏，图片地址与圆形视图一致。

将构建产物中的 16 张原画逐一与源文件及 `ASSET_LICENSES.md` 的 SHA256 记录比对，结果一致。Claude 与 Gemini 的文件与初始参考图一致。人工对照 GPT 的下颌、领口、袖肩和胸针位置，另看 DeepSeek 发束和 GLM 领结方向。姿势的自然程度由人工判断，布局测试只验证显示行为。

| 随包图片 | 内容 |
|---|---|
| `gpt-reference.png` | 左右保留 Claude、Gemini 原图，中间为重绘的 GPT，同尺寸对照 |
| `families.png`、`preview.png` | 桌面程序中的模型形象区及其四列放大预览 |
| `portraits-art.png`、`portraits-large.png` | 16 张方形原画、16 张圆形头像与独立角标的组件预览 |
