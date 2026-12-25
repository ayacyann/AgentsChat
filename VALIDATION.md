# AgentsChat 0.5.6 本机验证记录

**测试环境**　2026 年 12 月 24 至 25 日，Windows x64、WebView2、Tauri、Rust MSVC、Node 24、本机 Magpie。桌面测试使用独立用户数据目录。真实请求只使用合成消息、临时算术项目、示例网页需求和本机测试证据。接入方式见[接入指南](AGENT_GUIDE.md)。

## 0.5.6 心跳、长任务和实时输出

- **六分钟实测**。用 Windows EXE 和仅监听本机的模拟供应商创建 6 项 HTML 网页任务，在两项并行开发各自返回第一段后暂停服务端正文。第 60、125、175、240、300、355 秒仍可查到两个请求，未出现无输出提醒。达到 360 秒显示提醒，两个任务继续等待，累计 POST 数仍为 4（规划 1 次、准备 1 次、开发 2 次）。恢复发送后余下三项继续执行。验收前原项目没有候选文件，确认写入后两个文件逐字一致。
- **可配置检查**。[保存与恢复默认](docs/agentschat/screenshots/project-heartbeat.png)验证心跳 10 秒、提醒 360 秒。实测运行时把检查间隔改为 1 秒，提醒改为 0，心跳继续递增，最后输出时间和授权版本保持不变。边界用例另覆盖第 359 秒、360 秒、收到正文后重新计时及非法参数。
- **按任务查看**。[两路输出中的页面开发任务](docs/agentschat/screenshots/project-live.png)展示本任务的公开摘要、文件片段、字数和执行记录。切换到其他会话、重开任务或切换页签能继续看到最新内容。另一任务正文、原始推理字段和工具参数均未进入此卡片，预览没有写入本地历史。暂停、继续、手动停止两项并行请求后连接均关闭，未改动原文件。单聊收到片段后正常结束，手动停止一次无输出请求后能再次对话。
- **旧记录**。从 0.5.5 的隔离数据目录升级到 0.5.6，六项待批准分工不变，切换主控、权限、暂存、重新载入与输入快捷键通过回归测试。另用一份包含「客户端 170 秒未完成」的六任务失败记录验证「按原计划重跑」。失败会话保留，另一个会话载入分工，待批准时新增模型调用数为 0。
- **客户端回归**。本地模拟供应商接入真实 Codex、DSH、Antigravity、Claude Code、WorkBuddy、MiniMax Code、Qwen Code、Gemini CLI、Pi、Kimi Code 和 API 直连。上述 11 条通道都在结束前显示部分正文。直连等待响应头 183 秒，本机 Codex 和 DSH 生成均超过 180 秒。长任务各收到一次 POST。手动停止会释放连接，直连可处理网关直接返回的完整 JSON。DSH 和直连都拒绝了返回另一模型或中途断开的响应，未发生推理重发。以上模拟结果不能代表所有服务端的流式能力或时限。
- **真实 Magpie 联调**。临时算术项目使用 WorkBuddy 的 DeepSeek V4.1 Flash 和 GLM 5.3 Flash。5 项任务、6 次请求、并发峰值 2，约 40 秒完成。两份独立模块的单测与集成测试共 3 项全部通过，审查后在临时项目中验收写入。另用 DSH 经 Magpie 调用同一 DeepSeek 模型，随机短码完全匹配。
- **发布检查**。经过解压的 EXE 与构建产物 SHA-256 一致。检查了 76 份归档文件和本地文档链接。WebView2 下验证了 820 × 600 窗口的设置、滚动查看与回到最新、取消连通性测试、重启后保留直连开关。原有十个工作流和四成员并行测试均使用模拟服务验证。
- **自动化测试**。Rust 默认测试 52 项通过，4 项依赖额外环境的测试单独标记。Node 的心跳、Web 请求、WorkBuddy、执行通道和恢复共 27 项通过。Web 请求使用隔离的本地应答服务，检查了静默时取消、接口报错、释放占用和多字节分段。

## 当前工作区的持续会话验证

### SSH 远端导入与失败复核增量验证

- 读取本机 OpenSSH 配置并过滤通配符 Host。当前配置中的 `AYA` 和 `405` 均解析出用户、主机、`~/.ssh/id_ed25519`、38425 转发和 30/6 保活参数。
- 使用 `ssh -o BatchMode=yes ... AYA "echo AgentsChat-SSH-ready"` 与同样命令连接 `405`，两台远端均返回 `AgentsChat-SSH-ready` 并以 0 退出。两台主机是 Windows OpenSSH，等价的 PowerShell 结构化目录脚本返回 JSON，验证了目录浏览回退路径。未在远端写入文件。
- 远端项目导入使用受控 `scp -r`，默认权限为只读，界面另提供读写和完全权限。权限值写入新建项目配置，远端目录仍保持不变。大于 1 MiB 的远端文本只提示先复制项目后本地分析。
- 未批准计划支持同一会话追加消息并重新生成完整计划。子 Agent 运行失败会生成公开失败消息并交给主控分析，计入回退次数，达到阈值后由固定主控接管未完成任务。项目页的实时协作流移动到内容底部，成员卡片仅显示公开状态和答复。
- 本轮已通过 `npm run build`、`cargo check --features custom-protocol` 和远端模块单元测试。按项目规定的 `npm run tauri -- build --no-bundle` 生成 `src-tauri/target/release/AgentsChat.exe`，SHA-256 为 `B5A5A2C305D895E7B5E34C4CBF463F6A8EB99558B07A8E7420F6C2A5BB2D046F`。

- **上下文隔离单测**。新增 Rust 单测确认两个使用同一模型的成员仍按“成员 + 路由”分开保存公开上下文，每个成员最多保留最近 12 条；恢复执行时，主控对话和成员上下文会一起迁移到新执行器。
- **构建检查**。`npm run build`、`cargo check --features custom-protocol` 和 `cargo test --features custom-protocol` 通过。桌面端连续对话的真实 Magpie UI 联调需要在应用窗口中发送追加消息，本轮没有完成这一步，因此没有把未完成的交互误记为通过；此前的 Magpie 多 Agent 实测仍保留在本页。
- **实时协作流**。项目面板新增左右分栏式消息流，用户和主控在右侧，成员公开回报、执行状态和最终答复在左侧。成员汇报默认以 180 秒为基准，协调器按任务规模调整到 60～900 秒范围，主控空闲时复核并把指导排入后续派发。配置项支持 0 关闭，普通本机心跳和 360 秒提醒保持独立。用户头像可在「外观与配色」中自定义，默认使用应用图标并以圆形裁切对齐模型头像。
- **本轮真实 Magpie**。`cargo test --release --features custom-protocol -- magpie_live_project -- --ignored --nocapture` 通过。WorkBuddy 的 DeepSeek 与 GLM 完成 5 项任务、6 次请求、并发峰值 2，测试副本通过并写入两个结果文件。总耗时约 45 秒，低于默认的成员汇报基准，因此本次没有触发主动汇报回合，不能把该场景当作心跳复核的实测证据。

## 0.5.5 计划恢复与输入快捷键

以下升级测试使用两个版本的 Windows EXE、独立的 WebView2 数据目录、临时网页项目和本地模型模拟服务。模拟服务只监听回环地址。测试数据来自临时目录，未访问用户的实际项目，也未调用真实模型。

- **旧版直接升级。** 在 0.5.4 选择 HTML 网页制作，实际生成 6 项待执行任务。关闭后再次打开旧版，让它自行标为「已中断」。使用同一份测试数据启动 0.5.5，点[恢复原计划](docs/agentschat/screenshots/project-recovery.png)。原分工、任务依赖和读写路径一致，未新建会话，也没有重新调用主控。该目录同时发起另一轮被拒绝。
- **再次退出。** 临时 `config.yaml` 含模拟凭据，首次批准被拦截。移出读取清单、编辑要求并调整测试任务模型后，先刷新再重启。恢复后编辑仍在。全程只有一次规划和六次执行请求，原配置文件未变。确认验收后才写出 `index.html`、`app.js`，分别核对正文。
- **授权变化。** 后台会话和旧主控在第二位的记录按实际通道恢复。暂存后刷新、打开项目设置、再次恢复均保留编辑，旧执行编号无法再获批。模拟已开始的任务，移除一位模型后必须手动补充分工。新会话使用当前只读权限，写入请求在模型调用前被拒，原记录不变。另用五成员样例核对同一 Agent 下不同型号的排序、绑定和端点变化。
- **快捷键。** 单聊、普通协作和项目目标均测试 Enter、Shift+Enter、Ctrl+Enter、选区替换、光标位置、撤销、字数上限和长按事件。在 Windows EXE 的 WebView2 中用两种换行键输入三行中文。单聊和普通协作取消授权后保留原文，没有发送请求。再按 Enter 并同意授权后，单聊收到 1 次请求，双模型协作按起草、审查和定稿收到 3 次。逐条核对用户正文与本地消息，换行位置一致。项目目标按 Enter 只打开授权窗口。用合成的组合输入和 229 键码事件验证不误发，未操作真实输入法候选窗口。
- **回归范围。** 40 项默认 Rust 测试、4 项恢复逻辑测试、9 项 WorkBuddy 测试和 8 项通道测试通过。单独运行本机测试器用例，确认 Python、npm 和 Cargo 在临时副本中通过。桌面版在本机模拟服务上测试 10 个内置工作流，覆盖并行开发、同组顺序、文件保护、审查退回、测试授权和单独确认写入。只读测试样例有意保留两个失败用例，已确认报告和失败状态在重载后保留，项目文件未修改。
- **测试边界。** 旧版没有保存未验收文件和完整模型输出。中途退出的记录只能复用清单重新执行。没有保存清单或正在应用文件、停止的记录不自动重跑。

## 0.5.4 主控锁定与文件保护

- **排序与切换。** 在 820 × 560、1100 × 720、1440 × 940 三种窗口中核对[设置页](docs/agentschat/screenshots/project-members.png)和[右侧项目池](docs/agentschat/screenshots/project-promoted.png)。主控只有锁定标记。拖动到主控上方、向上移动和 Home 键最多把普通成员移到第二位。四人项目更换主控后，其他成员相对顺序、权限、组名和固定阶段绑定保持不变。另验证了预览、取消、保存、重新加载和移除主控后接任。
- **旧数据。** 在单独的测试配置中还原了原主控为第三位的旧项目。另在桌面版构造一条主控编号为 2 的旧任务，重载后右侧优先显示原主控。逐项比较任务执行者、文件作者和已保存的任务配置，未发生改写。
- **真实双模型。** 2026 年 12 月 25 日在 Windows x64 的 0.5.4 EXE 中通过本机 Magpie 选择 WorkBuddy 两个 API 直连模型。在右侧将 GLM 5.3 Flash 设为主控，DeepSeek V4.1 Flash 自动顺延到第二位。项目与账号并发均为 2，均属「开发」顺序组。GLM 先实现加法，DeepSeek 随后实现倍增，按宿主时间戳检查两次写任务无重叠。共 5 项任务、6 次模型请求，用时约 64 秒。Node 在副本中运行 3 项检查全部通过。确认前原目录没有新增实现，确认后逐项检查文件内容并重新加载会话。
- **[批准拦截](docs/agentschat/screenshots/project-protected.png)。** 独立回环服务配合临时 `config.yaml` 和模拟令牌。测试写入路径命中时定位并选中文本，禁止自动移除写入。两个读取声明使用不同大小写，移出读取清单后恢复各自的其他路径。界面及会话存储未出现模拟令牌。两次拦截和修改计划时模型请求数没有增加，仍在等用户批准。重新批准后并行峰值为 2，三项算术检查通过。配置文件内容未变。另用 Rust 验证空字节、私钥标记、无效编码、普通错误兼容性和安全配置重试。
- **回归。** 常规 Rust 测试 37 项通过，4 项环境或安装测试默认忽略。前端构建、严格未使用项检查、通道与模型选择、16 个形象、40 种主题、10 个内置工作流通过。独立测试还覆盖 HTML 网页、PPTX、故意失败的诊断样例、多成员并发、同文件串行和验收前外部修改保护。回环测试不消耗模型额度。

## 0.5.3 会话工作流、客户端目录和模型卡片

### 会话隔离

- 在 820 × 560、1100 × 720、1440 × 910 验证「新建协作」与「新项目任务」。两个入口列出十个内置工作流和用户模板。先对比默认卡片宽高，再添加五个长标题自定义模板，检查等宽等高、内置名称显示和新增卡片的选择。旧排序保留其余项的先后关系，已移除模板只在原有草稿和历史任务保留。相邻的程序开发与程序测试、游戏开发与游戏测试分别同排。验证鼠标拖动、键盘移动、取消、保存及恢复默认顺序。
- 在[同一目录](docs/agentschat/screenshots/project-room-flow.png)保留「实验笔记」草稿，另一草稿从「程序测试」切换到「游戏测试」。把项目默认设为「HTML 游戏制作」后，前两份选择及目标保持不变。再次从首页选择其他工作流进入已有目录，项目默认值保持不变。
- 在另一个会话把同名自定义工作流的「验收说明」改成「新成果复核」，再删除模板。两份草稿重启后仍各有对应的[会话版本](docs/agentschat/screenshots/project-saved-flow.png)，新建列表里不再出现已删模板。旧记录有计划时从保存的阶段恢复，缺少历史选择的旧草稿按原项目默认值迁移。
- 在 Windows EXE 中对已验收任务和未通过的诊断任务分别验证侧栏换工作流。选择后生成新任务，原有记录的工作流、执行 ID、结果保持不变。重载后回到上次查看的会话。

### 本机 CLI 与通道

- Windows 进程检测了全部 21 个 CLI，检查结果不传回本机可执行文件和宿主路径。Codex 读取 9 个账号型号。[Antigravity 1.6.4](docs/agentschat/screenshots/agent-agy.png) 已登录，WebView2 显示的 23 个 ID 与 `agy models` 逐项吻合。验证勾选、取消和复检，没有向这 23 个型号逐个发起推理。
- WorkBuddy 列出 9 个客户端支持的型号，Gemini CLI 列出 4 个，OpenCode 列出 12 个。Grok、TRAE、Qoder、Zulu、Cursor、Kiro、Perplexity 提示登录。另 9 个客户端本次未发现可列出的原生型号。Magpie 绑定和账号登录单独检查。
- 隔离模拟环境逐项检查 21 个启动命令和终端请求。界面只显示短命令，启动请求只含客户端 ID，测试未实际打开 21 个登录窗口。客户端图标与混元默认模型分离。模拟图片延迟和加载错误均使用应用图标作为占位。
- 核对本机、代理、默认及自定义通道。覆盖未勾选时测试和单聊、目录搜索保留默认行、取消勾选、项目引用确认、凭据删除失败回滚、重载和代理端口变化。代理示例截图使用隔离的示例目录。[本机账号列表](docs/agentschat/screenshots/agent-catalog.png)和真实模型对话来自桌面版。

### 真实 Magpie 联调与本地回归

| 场景 | 实际结果 |
|---|---|
| [短对话](docs/agentschat/screenshots/agent-pair.png) | 本机 Magpie 连接 WorkBuddy CLI 与 ZCode。DeepSeek V4.1 Flash 起草、GLM 5.3 Flash 审查、DeepSeek 定稿，结果为 18 − 7 + 3 = 14。重载保留三条回复和双方通道 |
| [程序测试实测报告](docs/agentschat/screenshots/project-diagnosis.png) | 通过本机 Magpie 直连 WorkBuddy 的 DeepSeek 和 GLM。独立样例把倍增写成加 2。授权在临时副本运行 Node，3 例中通过 1 例、失败 2 例，GLM 定位缺陷，主控汇总报告。确认没有候选写入，原文件未改变，重载仍能看报告和未通过状态 |
| [HTML 网页制作](docs/agentschat/screenshots/project-web.png) | 在独立空目录用 Magpie 直连 WorkBuddy。DeepSeek V4.1 Flash 编写海风书屋活动页，GLM 5.3 Flash 负责检查和交互审查。首稿被退回，修订后再检查、审查、验收并写入单个 `index.html`。5 个阶段共 9 次请求，重启后保留结果。另用离线 Edge 在 1366、390、320 像素宽度验证三个分类、恢复全部、键盘焦点、触控模拟、展开收起和横向溢出。没有发起外部请求，手机尺寸使用浏览器模拟。浏览器验证是本次额外测试，应用静态检查本身不启动浏览器 |
| 离线工作流 | 使用本机模拟模型和真实桌面执行器，覆盖十项工作流与自定义并发。两个独立实现并发峰值 2，同组依次执行峰值 1，四个独立任务峰值 4。检查文件冲突、越权、外部变更、审查退回和重试，通过 python-pptx 对三页演示文稿进行独立检查，覆盖文件结构、元素边界、文本修改以及保存后重新读取。HTML 项验证调度及文本文件交付，未自动试玩或导出视频 |
| 回归 | TypeScript 严格检查、生产前端、Rust 单测及 Windows EXE 构建通过。8 项通道路由和 9 项 WorkBuddy 测试通过。16 个模型家族、8 种头像尺寸、40 组深浅配色及 5 种自定义颜色通过，最低对比度 4.73∶1 |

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

以下为旧版记录。自 0.5.4 起，换到第一位须使用「设主控」。在 Windows x64 的 0.5.1 EXE 使用本机 Magpie，通过 WorkBuddy 的两个直连模型完成一次[有序开发与验收](docs/agentschat/screenshots/project-ordered.png)。只使用随包的合成算术样例和一份禁止访问的标记文件。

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
| `npm run test:project-recovery` | 测试历史分工与 EXE 重启恢复。可用 `AGENTSCHAT_LEGACY_EXE` 指向 0.5.4，以 `AGENTSCHAT_TEST_EXE` 指向当前 EXE，未设旧版路径时使用当前版本重启。测试使用独立临时目录和本地模拟服务 |
| `npm run test:project-ui` | 在 Edge 中测试工作流、权限、主题、草稿与界面宽度 |
| `npm run test:model-picker` | 模拟客户端目录，检查选择器、单聊、主控锁定、移除与接任、成员拖动、权限和保存 |
| `npm run test:project-desktop -- --sequenced` | 本机模拟服务核对单聊实际通道、更换主控后的成员执行次序及旧任务编号 |
| `npm run test:project-desktop -- --live --sequenced` | **真实请求**。在 EXE 中将 GLM 设为主控并验证同组依次开发、测试、审查和验收 |
| `npm run test:project-desktop` | 使用独立的本地模型模拟服务，验证桌面命令、文件拦截与修改计划、并发、修订、拒绝与应用 |
| `npm run test:project-desktop -- --diagnostic` | 本地模拟模型，运行含两条预期失败用例的 Node 样例，检查报告与历史 |
| `npm run test:project-desktop -- --diagnostic --live` | **真实请求**。经本机 Magpie 让 DeepSeek 与 GLM 分析相同的失败样例 |
| `npm run test:project-desktop -- --web` | 在桌面端选择网页示例，模拟模型交付单个 `index.html`，验证差异、验收写入和重新加载 |
| `npm run test:project-desktop -- --web --live` | **真实请求**。用本机 Magpie 和两个模型完成海风书屋网页示例，产物只写入临时目录 |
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
- [代理识别示例](docs/agentschat/screenshots/agent-google.png)和[早期实测状态](docs/agentschat/screenshots/agent-verified.png)展示 Antigravity 的本机账号和代理分别检查。
- [WorkBuddy 配置](docs/agentschat/screenshots/agent-workbuddy.png)展示模型、执行客户端与供应商的关系。
- [Codex 和 Antigravity](docs/agentschat/screenshots/agent-pair-google.png)完成起草、审查、定稿。Sol 起草，Gemini Hydrogen 审查，Sol 定稿，计算结果为 12 − 5 + 2 = 9。复检及还原会话后，3 条回复与 2 个席位均保留。
- [WorkBuddy 和 ZCode](docs/agentschat/screenshots/agent-pair.png)完成起草、审查、定稿。DeepSeek V4.1 Flash 起草和定稿，GLM 5.3 Flash 独立审查。计算结果为 18 − 7 + 3 = 14。重载后核对 3 条回复与 2 个席位，结果一致。

## 可重复执行的验证

在项目根目录使用 PowerShell。真实联调命令只在明确允许消耗供应商额度时运行。界面测试使用独立 WebView2 数据目录，不导入用户聊天历史。

| 命令 | 覆盖范围 |
|---|---|
| `npm run build` | TypeScript 和生产前端构建 |
| `npm run test:workbuddy` | 9 项 · 固定供应商、完整答复、两种起草顺序、取消、错误中止、多审查席隔离和人物映射 |
| `npm run test:agents` | 8 项通道和旧会话迁移判断，另在 820、1440 像素宽度模拟完整界面，验证登录、代理切换和旧会话保护、凭据缺失、批量选模、测试消息隔离、同 CLI 多模型协作与重载 |
| `npm run test:provider-control` | 空配置、代理选择、删除和恢复、头像、主题及 21 款 CLI 的安装界面 |
| `npm run test:monitor` | 提醒边界、设置校验、部分 JSON、6 个任务、并行实时输出、切换会话、旧版超时重跑和手动停止 |
| `npm run test:monitor-clients` | 通过模拟供应商检查已安装 CLI 的分段正文、手动停止、直连兼容、模型不匹配和中断 |
| `npm run test:monitor-long` | 直连静默、Codex 和 DSH 长生成，约 3 分钟，使用本机模拟服务 |
| `npm run test:monitor-reminder` | 实际等待超过 6 分钟，两路分段回复中途静默，核对提醒时间与请求次数 |
| `npm run test:desktop-controls` | 隔离的 Windows 发布版，检查主题、默认池、头像、删除恢复与安装保护 |
| `npm run test:desktop-flow -- --verify-agy` | 调用本机 `agy models` 核对 EXE 中的模型 ID，需 CLI 已登录。使用 `--live` 时另发起真实协作 |
| `npm run test:desktop-flow -- --live` | **真实请求** · 空配置手动添加 WorkBuddy 和 ZCode，三步协作和重载 |
| `npm run test:portraits` | 820、1280 像素窗口中的 16 个形象与八种尺寸 |
| `cargo test --release --features custom-protocol --manifest-path src-tauri/Cargo.toml --bin crewvela` | 0.5.6 默认通过 50 项，4 项依赖额外的本机环境或安装操作，按需单独运行 |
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

在 Edge 中运行 `npm run test:portraits -- --preview`，使用模拟桌面接口检查 820 和 1280 像素宽的布局。两种布局都覆盖 20、28、36、46、48、50、64、76 像素八种头像尺寸。16 个角标名称与模型家族匹配，角标位于右上外沿。切到原画后角标隐藏，图片地址与圆形视图一致。

将构建产物中的 16 张原画逐一与源文件及 `ASSET_LICENSES.md` 的 SHA256 记录比对，结果一致。Claude 与 Gemini 的文件与初始参考图一致。人工对照 GPT 的下颌、领口、袖肩和胸针位置，另看 DeepSeek 发束和 GLM 领结方向。姿势的自然程度由人工判断，布局测试只验证显示行为。

| 随包图片 | 内容 |
|---|---|
| `gpt-reference.png` | 左右保留 Claude、Gemini 原图，中间为重绘的 GPT，同尺寸对照 |
| `families.png`、`preview.png` | 桌面程序中的模型形象区及其四列放大预览 |
| `portraits-art.png`、`portraits-large.png` | 16 张方形原画、16 张圆形头像与独立角标的组件预览 |
