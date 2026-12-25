# Agent 接入与代理检查

适用版本为 AgentsChat 0.5.6 Windows x64。下面列出的版本和结果来自 2026 年 12 月 24 至 25 日的本机联调。模型目录和账号权限会变化，重新检查即可获得本机当前状态。

「单独对话 → 选择」和「项目模型池 → 添加成员」共用通道选择器。本机默认沿用客户端的当前配置，本机指定会附带明确的模型 ID。API 直连由应用访问模型接口，CLI 代理由客户端调用指定的 Magpie 或自定义供应商。两种方式即使显示相同模型名，也会保留各自的执行路径。[WorkBuddy 客户端](docs/agentschat/screenshots/agent-workbuddy.png)在左列、标题和客户端配色选项使用自己的绿色标识。默认模型使用混元人物头像。头像按手动设置、识别到的型号、WorkBuddy 的混元默认形象依次选择。没有对应形象或头像加载失败时，显示 [AgentsChat 的应用图标](docs/agentschat/screenshots/agent-avatars.png)。指定 DeepSeek 或 GLM 等型号后，仍能看到对应的头像。

单聊和普通协作使用 **Enter** 发送消息，**Shift+Enter** 或 **Ctrl+Enter** 换行。项目目标使用相同的换行键，按 Enter 打开授权确认。输入法选词时回车不发送。

## 在目录中协作

从侧栏「打开项目」进入「项目设置 → 模型池与主控」。同一 Agent 可添加多个明确的模型 ID。只把愿意接收本次项目内容的通道放入项目模型池。切换上游后如果原通道被标记为不可用，请重新检查并在新任务中指定替代通道。项目工作流、并发与测试详见[项目指南](PROJECT_GUIDE.md)。

## 首次选择模型

[新配置](docs/agentschat/screenshots/agent-empty.png)的 Magpie 模型池为空，普通协作显示 **0/2**，单聊常用列表为空。启动和复检只展示目录与绑定。没有安装 Magpie，或只接入了部分客户端时，可以使用本机配置、自定义 API 或实际可见的代理模型。

升级时保留已保存、已固定或已用于项目的选择和历史记录。旧版空白协作里的示例席位会清空。以前选过但现在用不到的通道可[单独删除](#清理默认项与不用的模型)。

## 先看哪一项

1. 打开 **配置供应商 → 执行通道**，搜索 Agent 名称。可以输入“反重力”“智谱”“千问”“DeepSeek”或“CodeBuddy”。
2. 看 **本机账号** 和 **代理**。本机账号只对应此 CLI 的原生模式。如果出现 **Magpie 免登录**，当前应用能把由网关授权的模型传给该 CLI，使用此方式无需另登该 CLI 的官方账号。上游订阅或 API 仍需在 Magpie 中可用。已加载模型目录无法证明调用额度或协议可用。
3. 在 **本机配置** 勾选本机型号，或在支持代理的 Agent 或 **API 直连** 下切到 **Magpie** 勾选指定型号。勾选即保存，取消即移除。各 CLI 的本机默认项排在首位，始终可以在这里重新勾选。目录较长时可以搜索型号、ID 或供应商。搜索时默认项仍排第一。已解析出绑定的型号会标明「当前代理」。
4. 在同一张卡片点 **测试** 或 **单聊**，不用事先加入模型池。测试需要确认，发送一次随机短码并核对回复，记录耗时，不写入聊天历史。未勾选的通道只用于该次单聊，不会加入其他会话的选择器。CLI 可能添加自己的系统提示。发送消息或确认测试会消耗相应供应商的额度。
5. 在 Magpie 中切换账号、供应商或模型后，无需重启 AgentsChat。点 **检查登录与代理** 即可重查所选 CLI、共用网关和已保存凭据。要检查刚安装或更新的所有 CLI，点左侧或右侧模型池的 **重新检测**。结果会更新，同一轮复检期间按钮不可重复提交。

| 显示 | 已确认的信息 | 建议操作 |
|---|---|---|
| 已登录 | 客户端状态命令报告登录，或本机账号目录可用 | 选择账号可用模型，必要时再测试 |
| 需登录 | 本机账号通道明确提示缺少登录 | 在本机配置页复制登录命令，或使用支持的独立代理 |
| 未见配置 | 在默认目录未发现常用配置文件 | 可以先测试，其他目录或系统凭据仍可能有效 |
| 配置待验证 | 存在本机配置或客户端报告使用服务凭据 | 不推断凭据有效期，使用测试验证 |
| 状态待确认 | 客户端没有可靠的只读检查结果 | 登录后复检或手动测试 |
| 已接代理 | 检测到与目录匹配的明确绑定 | 可以查看代理型号，直接测试、单聊或勾选 |
| 目录已接入 | Magpie 向 WorkBuddy 导入模型菜单，未指定全局模型 | 勾选需要的具体模型 |
| 代理已配 | 已手动加入可以使用的 Magpie 通道 | 核对供应商和模型再测试 |
| 代理栏显示未配置 | 当前客户端没有可确认的绑定或已加入的代理 | 按需选择目录中的模型，也可留空 |
| 代理待查 | 绑定记录和配置不一致、网关不可用或目录没有该模型 | 核对 Magpie 的 Agent 页面并复检 |
| 需要网关认证 | 本机模型目录返回 HTTP 401 或 403 | 核对网关设置，或在自定义 API 中提供该网关的有效密钥 |
| 系统凭据缺失 | 原来保存的通道没有可用密钥 | 重新保存一条有效通道，再删除旧通道 |
| 未找到 | 未发现可启动的客户端 | 在未安装列表中复制指令或点自动安装 |
| 检测异常 | 找到了入口但版本检查失败，或读取客户端失败 | 检查依赖和路径后重新检测。安装器不会覆盖已有目录 |

**检查与测试的区别**　应用启动、全局复检和单客户端复检都不会提交推理任务。部分 CLI 的版本、自检、账号或目录查询可能访问其服务端。测试需要确认，复检会清除过期的测试结果。检测不自动登录、不修改 Magpie 代理、不复制原厂账号令牌。

## 启动命令和模型目录

在「本机配置」展开「在终端启动或登录」，复制 `agy login`、`codex login` 等短命令，或直接点「在终端启动」。手动复制的命令需要在当前终端能找到该工具。内置按钮只向桌面端传客户端 ID，由桌面端使用已检测的安装位置和固定参数启动。安装位置不进入展示的命令。

| 来源 | 客户端 | 界面行为 |
|---|---|---|
| 本机账号 | Codex、Antigravity | 检查登录，读取账号目录。可同时勾选同一客户端下的多个型号 |
| 客户端目录 | WorkBuddy、Gemini CLI、OpenCode | 显示客户端支持或内置的型号。账号、地区和额度以测试为准 |
| 登录后查询 | Grok Build、TRAE、Qoder、Zulu、Cursor、Kiro、Perplexity | 明确需要登录时提示登录。登录后通过对应工具重新查询 |
| 本机配置或已配置列表 | Claude Code、Kimi Code、Mistral Vibe、Qwen Code、Pi | 读取可识别的模型 ID 或别名。没有条目时保留本机默认配置和手填方式 |
| 默认或手填 | MiniMax Code、GitHub Copilot | 未取得稳定的原生目录时，可沿用默认值或手填客户端支持的 ID |
| 原生仅默认 | ZCode、DSH | 由客户端配置选型。要指定模型，切到 Magpie 或兼容的第三方接口 |

**已登录 Antigravity 却没有型号时**，先看[本机配置](docs/agentschat/screenshots/agent-agy.png)而非 Magpie 的独立目录。支持状态命令的版本会先检查 `agy login --status`，再运行 `agy models`。0.5.3 支持由制表符分开的模型 ID 与名称，保留 Neon、Helium 的不同强度以及不含数字的 ID。界面显示可读名称，执行时传入原始 ID。若显示已登录但列表为空，可单独复检。若终端也查不到型号，请确认当前 CLI 使用的账号与目录权限。

## 本机验证矩阵

下表保留历次本机联调结果。“通过”表示对应 CLI 启动并通过指定协议收到了与随机短码完全一致的文本。0.5.3 的目录复核和实际对话见[本版验证记录](VALIDATION.md)。代理验证使用本机 Magpie 授权的后端，不能据此推断该 CLI 的官方账号已登录。版本号由本机程序返回，以下名称链接指向相关项目或使用文档。

| 执行 Agent | 本机版本 | 允许外接的协议 | 真实代理短码测试 |
|---|---|---|---|
| [Codex](https://developers.openai.com/codex/noninteractive/) | 0.180.0-alpha.5.1 | OpenAI Responses | GPT-6.1-Sol 通过，另测本机账号通过 |
| [Antigravity](https://antigravity.google/docs/settings/?app=cli) | 1.6.4 | Gemini API | Gemini 4 Hydrogen 代理通过。0.5.3 另核对了已登录原生账号的 23 个 ID |
| [ZCode](https://github.com/zai-org/ZCode) | 0.18.4 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [WorkBuddy / CodeBuddy CLI](https://www.codebuddy.cn/docs/cli/models) | 2.176.0 | OpenAI Chat Completions | DeepSeek V4.1 Flash 通过 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 0.3.0-rc.4 | OpenAI Chat Completions | DeepSeek V4.1 Flash 通过 |
| [Claude Code](https://code.claude.com/docs/en/llm-gateway-rollout) | 2.1.310 | Anthropic Messages | Claude Opus 5.5 通过 |
| [Kimi Code](https://www.kimi.com/code/docs/kimi-code-cli/reference/kimi-command) | 2.11.0 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [MiniMax Code](https://github.com/MiniMax-AI/minimax-code) | 0.9.2 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/headless/) | 0.31.1 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [Gemini CLI](https://geminicli.com/docs/reference/configuration/) | 0.74.1 | Gemini API | Gemini 4 Hydrogen 通过 |
| [Grok Build](https://x.ai/cli) | 1.0.116 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli/configuration-reference) | 3.2.9 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [OpenCode](https://opencode.ai/docs/cli/commands) | 1.19.6 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md) | 1.11.0 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference) | 1.0.129 | OpenAI Chat Completions | GLM 5.3 Flash 通过 |

下列 6 个客户端已安装并完成状态检查，本次都要求本机登录。应用为它们提供本机通道，未验证登录后的推理。不会把它们转接为其他 CLI 或 API 直连。

| 执行 Agent | 本机版本 | 账号检查 | 本机调用方式 |
|---|---|---|---|
| [TRAE CLI](https://docs.trae.cn/cli_models?lang=zh) | 0.226.0 | `login status` | `exec`，只读 |
| [Qoder CLI](https://docs.qoder.com/cli/custom-models) | 1.2.4 | `status` | 打印模式，第三方模型需先在 Qoder 中配置 |
| [百度 Zulu](https://developer.baidu.com/article/detail.html?id=3554280) | 1.8.4 | `status` | Ask 模式 |
| [Cursor Agent](https://cursor.com/docs/cli/installation) | 2026.12.23-045d656 | `status` | Ask 模式 |
| [Kiro CLI](https://kiro.dev/docs/cli/reference/cli-commands/) | 3.14.0 | `whoami` | 非交互聊天 |
| [Perplexity](https://github.com/perplexityai/perplexity) | 2026.12.23.1797984783+5211dfa | `account status` | Computer 云端临时会话，可能消耗积分 |

另有 **API 直连**。它使用 Chat Completions，无需安装 CLI。WorkBuddy 可以作为执行端，也可以作为 Magpie 的上游供应商。例如“ZCode + WorkBuddy + GLM”由 ZCode 执行，费用和账号来自 WorkBuddy。

## 连接方式

### 本机账号或已有配置

完成终端登录后点击「检查登录与代理」。网页端登录、桌面应用登录与 CLI 登录有时相互独立。WorkBuddy 在本机调用随应用安装的 CodeBuddy 命令行入口，不能由桌面应用的在线状态推断其原生 CLI 账号已授权。

- Codex 通过 `login status` 查询账号，调用 [App Server 的模型目录](https://developers.openai.com/codex/app-server/) 读取可用选项，使用 `codex exec` 执行。本机模式忽略用户配置中的自定义供应商路由。需要使用 Magpie 时在应用内选择对应模型。
- Antigravity 使用 `agy models`，Gemini CLI 使用 `gemini models --output-format json`。它们是两个独立的执行环境。Gemini CLI 可能在没有可用凭据时仍能列出模型。
- Claude Code 查询 `auth status --json`，Grok Build 读取 `models` 的明确登录提示。MiniMax 和 OpenCode 只能提供部分供应商信息。状态命令没有明确结论时，程序只报告可观察到的配置证据。
- 其他客户端按能力使用版本检查、官方账号命令、配置文件存在性或试聊结果。DSH、ZCode 的本机通道使用客户端默认模型。指定具体后端时选择外接方式。客户端默认项可能跟随对应工具的配置变化，复现实验时优先使用明确的模型 ID。

### Magpie

参考 [Magpie 快速上手](https://usemagpie.ai/docs/zh/start)、[配置变更说明](https://usemagpie.ai/docs/zh/agent-drift)、[WorkBuddy 接入说明](https://usemagpie.ai/docs/zh/workbuddy) 和 [CodeBuddy 接入说明](https://usemagpie.ai/docs/zh/codebuddy)。

1. 在 Magpie 中配置供应商并保持本机服务运行。AgentsChat 读取 `MAGPIE_ADDR` 或本机状态快照中的网关地址，缺省使用 `http://127.0.0.1:3425/v1`。自动检查只接受 `127.0.0.1` 或 `localhost` 加有效端口。不会扫描局域网或尝试未知端口。
2. 启动时查询 `GET /v1/models`，校验供应商前缀和 `owned_by`。只有明确的 `供应商/模型` 会进入可选目录。目录中的模型不会自动添加到普通协作、单聊或项目的模型池。`auto/模型` 只有在归属唯一且目录也提供对应的明确 ID 时才会解析。对话请求固定到具体 ID。
3. 读取 `~/.config/magpie/applied.json` 和 `~/.cache/magpie/agents-state.json` 中的已应用模型、网关地址、接入标记。针对常用客户端核对其本地配置。典型位置包括 `.codex/config.toml`、`.gemini/antigravity-cli/magpie-settings.json`、`.claude/settings.json`、`.dsh/profiles/*/cordis.patch.yml`、`.grok/config.toml` 及 WorkBuddy、CodeBuddy 的 `models.json`。数据格式以本机版本为准。配置位置或格式不同可能无法确认绑定，此时仍可手动选择目录中的明确模型。
4. 自动识别不改写这些文件。用户选择 Magpie 后，每次 CLI 请求会建立独立的临时配置。代理通道不导入 CLI 原有的账号凭据。网关仍需要用户拥有相应的上游授权。代理只是连接方式，本机账号登录状态独立显示。
5. 发送前再核对网关地址和目录。旧版保留的绑定通道还会重查当前绑定。已显式添加、手工固定的模型不会追随自动路由变化。若模型下架或地址更换，则暂停该通道，保留历史。请重新检测并在新会话里选择可用通道。
6. 本机网关需要认证时，可以通过“自定义 API”显式添加带密钥的服务。应用不会从 Magpie 或其他 Agent 的账号文件自动提取密钥。选择第三方网关前请确认协议与服务条款。

### 自定义 API

| 执行方式 | 填写的基址示例 | 认证及注意事项 |
|---|---|---|
| DSH、WorkBuddy、ZCode 和其余 Chat Completions 客户端 | `https://provider.example/v1` | Bearer。服务须兼容相应 CLI 的请求字段及流式事件 |
| Codex | `https://provider.example/v1` | Bearer。需要 Responses 接口，仅提供 Chat Completions 的服务无法直接使用 |
| Claude Code | `https://provider.example` | Bearer 或 x-api-key。基址末尾不加 `/v1`，需要 Anthropic Messages 及其事件流 |
| Antigravity、Gemini CLI | `https://provider.example` | Gemini API Key。请去掉版本路径，模型 ID 去掉 `models/` 前缀 |
| API 直连 | `https://provider.example/v1` | Bearer。应用直接调用 Chat Completions，检查响应模型名、文本内容及截断状态 |

地址示例使用保留域名，请更换为你授权的真实供应商地址。远程地址必须使用 HTTPS 和密钥，免密模式只接受回环地址。密钥保存在 Windows 凭据库，读取状态只向界面返回是否存在。切换地址或认证类型会清空正在输入的密钥。应用不会在启动时逐一向任意第三方地址发送用户密钥。要验证某项服务的实际权限，请执行该模型的测试。

### 两个可复现的例子

- **DeepSeek 与 GLM**　在 WorkBuddy 的 Magpie 页选择 `workbuddy/deepseek-v4.1-flash`，ZCode 选择 `workbuddy/glm-5.3-flash`。新建协作后，让 WorkBuddy 起草、ZCode 审查、WorkBuddy 定稿。若偏好 DeepSeek 原生 Agent，可把起草席换成 DSH，保留同一个完整模型 ID。
- **Codex 与反重力**　在 Codex 本机配置勾选可用的 Astra 和 Sol，在 Antigravity 本机配置勾选可用的 Neon 和 Helium。四项可分开添加到项目，也可选其中两项分别起草与审查。各账号支持的型号以实际目录为准。

## 清理默认项与不用的模型

在[执行通道](docs/agentschat/screenshots/agent-remove.png)选择客户端或「API 直连」，切换到对应来源，取消勾选待移除的通道。也可在「单独对话 → 选择」点相应的垃圾桶。普通未使用的目录项可直接取消。有关联项目、常用项、名称设置或密钥时请核对影响范围。只想移出快捷列表时，点图钉即可。

- 本机默认配置可取消。配置页始终保留第一行，方便再选。复检、重启和重新读取代理目录均不会把已取消的通道重新放进常用列表或项目候选。
- 删除按客户端、接入方式和具体型号区分。同一模型经其他客户端或接口接入时单独保留。删除自定义通道会移除配置和对应的系统密钥。凭据库拒绝操作则回滚本次变更。不会注销账号、删除上游模型或卸载 CLI。
- 这会同时清掉常用项、项目成员及指向它的阶段绑定。主控被删除时由第一位剩余成员接任。若没有成员，请先添加。项目正在使用该通道时需先停止或完成任务。旧对话和已结束任务仍可查看。
- **重新启用**时，在原来的客户端和来源页重新勾选。手动添加、已从目录下架的型号和独立 API 需要重新填写有效配置。恢复后请重新设置图钉、显示名和项目分工。

## 安装与维护

### 在应用内安装

1. 打开 **配置供应商 → 执行通道 → 未安装**，选中目标 Agent。每张[安装卡片](docs/agentschat/screenshots/agent-install.png)列出发布来源、版本、PowerShell 命令及安装说明。已检测到的客户端保持原样。
2. 点 **自动安装**，核对来源和目的目录后确认。应用按需准备依赖，显示下载、解压、安装和验证进度。一次安装一个工具，安装阶段可取消。Windows 上部分文件需要等系统释放后才能移动。
3. 安装成功后自动复查版本、登录状态和 Magpie 代理。看到「需登录」时可复制本机登录命令，也可核对代理。复检不发送模型对话。若要验证供应商能否真正答复，请点模型旁的「测试」并确认。
4. 也可点 **复制命令**，读过厂商说明后自行在 PowerShell 运行，再点「重新检测」。npm 手动命令使用全局安装，建议 Node.js 24.24.0。部分厂商的命令直接运行在线脚本，使用前请核对发布域名。厂商脚本安装的最新版本可能与表中的固定版本不同。

自动安装适用于 Windows x64。安装器只接收客户端 ID，由桌面后端读取随程序编译的安装清单。它不会执行输入框、聊天消息或模型返回的命令。安装会联网，第三方软件包可能执行安装脚本。独立下载的压缩包和可执行文件会匹配固定校验值，npm、pnpm 与 Python 依赖由各自的包管理器处理。网络或校验失败时，可重试或按上游指引安装。

安装位置为当前用户的 `%LOCALAPPDATA%\AgentsChat\runtimes\managed\<客户端 ID>`，不修改系统 PATH。安装器先在临时目录运行 `--version`，通过后才移到目标目录。已存在的目录不会被覆盖。按需下载的 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/) 和 Python 环境可复用，取消某个客户端安装后，共享运行时可能保留。安装完成后在「本机配置」可复制完整启动路径。不要把该目录中的程序或个人凭据打进发布包。

### 0.5.3 自动安装清单

| 工具与来源 | 固定版本或提交 | 安装方式 |
|---|---|---|
| [Codex](https://github.com/openai/codex) | `0.180.0` | npm 包 `@openai/codex` |
| [Antigravity](https://antigravity.google/docs/getting-started/?platform=windows) | `1.6.4` | Windows x64 可执行文件，校验 SHA-512 |
| [ZCode](https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/docs/usage/01-quickstart.md) | `82a618d4` | GitHub 源码包，固定提交，pnpm 10.33.2 编译 |
| [WorkBuddy](https://www.codebuddy.cn/docs/cli/installation) | `2.191.6` | npm 包 `@tencent-ai/codebuddy-code` |
| [DSH](https://github.com/deepseek-ai/deepseek-harness) | `0.3.0-rc.4` | npm 包 `@deepseek-ai/dsh` |
| [Claude Code](https://code.claude.com/docs/en/setup) | `2.1.358` | npm 包 `@anthropic-ai/claude-code` |
| [Kimi Code](https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started) | `2.11.0` | npm 包 `@moonshot-ai/kimi-code` |
| [MiniMax Code](https://github.com/MiniMax-AI/minimax-code) | `0.9.2` | npm 包 `@minimax-ai/code` |
| [Qwen Code](https://github.com/QwenLM/qwen-code) | `0.31.1` | npm 包 `@qwen-code/qwen-code` |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | `0.74.1` | npm 包 `@google/gemini-cli` |
| [Grok Build](https://github.com/xai-org/grok-build/blob/main/README.md) | `1.0.116` | npm 包 `@xai-official/grok` |
| [TRAE CLI](https://docs.trae.cn/cli_get-started-with-trae-cli) | `0.226.0` | Windows x64 压缩包，保留运行资源 |
| [Mistral Vibe](https://github.com/mistralai/mistral-vibe) | `3.2.9` | uv 0.14.0、Python 3.14 和 PyPI 的 `mistral-vibe` |
| [OpenCode](https://github.com/anomalyco/opencode) | `1.19.6` | npm 包 `opencode-ai` |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/README.md) | `1.11.0` | npm 包 `@earendil-works/pi-coding-agent` |
| [GitHub Copilot](https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli) | `1.0.129` | npm 包 `@github/copilot` |
| [Qoder CLI](https://docs.qoder.com/cli/installation) | `1.2.5` | npm 包 `@qoder-ai/qodercli` |
| [百度 Zulu](https://developer.baidu.com/article/detail.html?id=3554280) | `1.8.4` | npm 包 `@comate/zulu` |
| [Cursor Agent](https://cursor.com/docs/cli/installation) | `2026.12.23-045d656` | 官方 Windows x64 压缩包及其自带的 Node.js |
| [Kiro CLI](https://kiro.dev/docs/cli/installation/) | `3.14.0` | 从 Windows MSI 提取 CLI，需 Windows Installer |
| [Perplexity](https://github.com/perplexityai/perplexity) | `2026.12.23` | 官方 Windows x64 发行包及其随附工具 |

ZCode 编译需要联网获取依赖，建议预留充足的临时空间并安装 Git。自动安装保留仓库根目录的 `LICENSE`、`NOTICE.md` 和构建产物的 `THIRD-PARTY-NOTICES.md`。WorkBuddy 入口优先使用已发现的客户端，可按需安装独立 CodeBuddy Code。OpenCode 使用当前适配器支持的 1.x 版本。

### 已有安装与迁移

早期联调环境已安装 Codex、Antigravity、DeepSeek Harness、Claude Code 和 WorkBuddy。为联调新增的 16 个客户端及其依赖安装在 `%LOCALAPPDATA%\AgentsChat\runtimes` 下，独立于项目发布包。没有把这些命令加入系统 PATH。应用可以自动找到上述目录，在终端中直接输入短命令则不一定可用。

| 目录 | 内容 |
|---|---|
| `node-runtime`、`npm` | 私有 Node 24.24.0 和 npm 包。包括 `@moonshot-ai/kimi-code`、`@minimax-ai/code`、`@qwen-code/qwen-code`、`@earendil-works/pi-coding-agent`、`@google/gemini-cli`、`@github/copilot`、`@xai-official/grok`、`@qoder-ai/qodercli`、`opencode-ai` |
| `zcode` | [ZCode 源码版本](https://github.com/zai-org/ZCode/tree/82a618d43999f50b22115cfba5d602ec2c6b9e8b) 构建的 `zcode.cjs` 和上游声明 |
| `zulu` | 独立的 `@comate/zulu` |
| `vibe`、`python` | Mistral Vibe 和独立 Python 环境 |
| `trae`、`cursor`、`perplexity`、`kiro` | 各厂商发布的 Windows CLI 文件。Kiro 使用提取并校验过签名的可执行文件，未进行机器级安装 |

换电脑时请按需安装对应客户端，不需要同时安装 21 个。发现顺序涵盖环境指定路径、用户常用安装目录、应用内置 CLI、PATH、npm 全局模块和上述本地目录。可以在启动前用进程级环境变量 `AGENTSCHAT_<大写客户端 ID>_CLI` 指定可信的绝对路径，仅接受 `.exe`、`.js`、`.cjs`、`.mjs`。例如 `AGENTSCHAT_ANTIGRAVITY_CLI` 或 `AGENTSCHAT_ZCODE_CLI`。指定了无效路径时，该客户端将显示未找到。不要把密钥放入路径。JS 入口需要 Node。

## 心跳与各通道的输出

在桌面版打开[心跳与输出](docs/agentschat/screenshots/project-heartbeat.png)调整参数。默认每 10 秒更新本机检查时间，连续 360 秒无新输出时提醒。对话、协作的生成请求和项目派发队列均可持续等待，直到完成、失败或手动停止。目录查询、启动握手、依赖安装以及本机测试命令仍有各自的限制。

| 通道 | 打开任务时可以看到的内容 |
| --- | --- |
| API 直连 | 优先请求流式答复。收到符合所选模型的内容后逐段显示。网关直接返回完整 JSON 时使用这一份回复。网关拒绝流式请求时，关闭设置中的流式开关后手动重试 |
| Codex | 优先尝试临时只读会话，核对模型、工具隔离和授权后接收正文片段及可用的公开摘要。若客户端在发送消息前无法建立这种会话，使用命令行事件模式。已发送的消息不会为切换模式再发一次 |
| DSH、Kimi Code | 自定义供应商或 Magpie 模式通过临时本机通道显示正文片段。使用原生账号时按客户端可见事件更新，可能在结束时才出现整段正文 |
| Antigravity、Claude Code、WorkBuddy、MiniMax Code、Qwen Code、Gemini CLI、Pi | 本机测试版本可以在结束前显示部分正文。不同版本、接口或模型的输出时机可能不同 |
| 其他 CLI | 显示进程心跳和可识别的执行步骤。没有公开增量事件时等待完整结果 |

客户端或供应商可能独立结束请求。对话提醒不会触发额外模型调用。执行记录只展示已识别的步骤和模型公开的摘要，不展示隐藏推理、工具参数或原始诊断日志。直连请求和 CLI 的停止操作无法保证上游撤销已经计费的工作。

## 数据与执行边界

- 对话、模型 ID、显示名称与来源保存在 WebView 本地存储。清理本地数据会影响历史。凭据库条目与通道 ID、执行 Agent、认证类型和基址绑定。删除自定义通道同时清理对应密钥，已存在的历史对话仍可查看。
- 默认把用户消息、必要的上下文和上一步产物交给所选客户端。CLI 可能添加系统提示、工作目录信息和客户端自身的上下文。ZCode、Copilot 和 Zulu 的命令行参数中可能包含任务正文，本机有权限查看进程信息的程序可能看到这些内容。
- 外接模式在子进程中使用临时工作目录、环境和配置，部分 CLI 需要短暂将密钥写入临时配置。正常退出时回收。原生模式由客户端负责账号和会话状态。代理与自定义 API 不改写用户现有的 Agent 配置文件。CLI 自身的更新检查、日志、缓存和供应商侧留存遵循各自产品策略。
- DSH 和 Kimi Code 的外接方式使用本次调用专属的回环端口和令牌，校验请求的模型与用户正文，移除工具定义，向所选供应商转发一次文本请求。最终答复仍须通过客户端和任务校验。此设置不改动用户的 Magpie 或客户端配置。
- Grok Build 的外接方式使用一次性本机端口和随机令牌。仅接受匹配当前模型、正文和系统指令的单次文本请求，过滤标题、仪表板摘要、附加机器信息和工具请求。上游须返回指定模型的完整文本。原生 Grok 账号模式仍受该客户端的附加请求行为影响。
- 本版的工具限制属于参数与会话级约束，不能替代操作系统沙箱。Perplexity 使用云端 Computer 临时会话，需要事先确认可将任务内容交给云端。
- 产品名称与图标用于说明兼容性。CLI 和网关是独立安装的软件，使用时应遵循相应供应商与订阅条款。发布包内授权说明见 [NOTICE.md](NOTICE.md)、[第三方许可](THIRD_PARTY_NOTICES.md) 和 [头像说明](ASSET_LICENSES.md)。
