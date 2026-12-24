# Agent 接入与代理检查

适用版本为 AgentsChat 0.4.0 Windows x64。下面列出的版本和结果来自 2026 年 12 月 24 日的本机联调。模型目录和账号权限会变化，重新检查即可获得本机当前状态。

## 先看哪一项

1. 打开 **配置供应商 → 执行通道**，搜索 Agent 名称。可以输入“反重力”“智谱”“千问”“DeepSeek”或“CodeBuddy”。
2. 看 **本机账号** 和 **代理**。本机账号只对应此 CLI 的原生模式。如果出现 **Magpie 免登录**，当前应用能把由网关授权的模型传给该 CLI，使用此方式无需另登该 CLI 的官方账号。上游订阅或 API 仍需在 Magpie 中可用。已加载模型目录无法证明调用额度或协议可用。
3. 看到 **当前代理模型** 时，可以直接点 **用代理单聊**。看到 **可选代理** 时，在 Magpie 页勾选模型并加入模型池。实际推理请求只在发送消息或确认测试后发出。
4. 试用新通道时，点该模型旁的 **测试**。程序只给选定通道发送随机短码，检查是否原样返回，记录本轮耗时。不会把测试消息写入聊天历史。CLI 会按自身实现添加必要的系统提示，测试可能消耗供应商额度。
5. 在 Magpie 中切换账号、供应商或模型后，无需重启 AgentsChat。点 **检查登录与代理** 即可重查所选 CLI、共用网关和已保存凭据。要检查刚安装或更新的所有 CLI，点左侧或右侧模型池的 **重新检测**。结果会更新，同一轮复检期间按钮不可重复提交。

| 显示 | 已确认的信息 | 建议操作 |
|---|---|---|
| 已登录 | 客户端状态命令报告登录，或本机账号目录可用 | 选择账号可用模型，必要时再测试 |
| 需登录 | 本机账号通道明确提示缺少登录 | 在本机配置页复制登录命令，或使用支持的独立代理 |
| 未见配置 | 在默认目录未发现常用配置文件 | 可以先测试，其他目录或系统凭据仍可能有效 |
| 配置待验证 | 存在本机配置或客户端报告使用服务凭据 | 不推断凭据有效期，使用测试验证 |
| 状态待确认 | 客户端没有可靠的只读检查结果 | 登录后复检或手动测试 |
| 已接代理 | 检测到与目录匹配的明确绑定 | 确认模型 ID，可以直接单聊 |
| 目录已接入 | Magpie 向 WorkBuddy 导入模型菜单，未指定全局模型 | 在当前任务选择具体模型 |
| 代理已配 / 可选代理 | 已保存可用的 Magpie 通道，或网关提供模型且本客户端支持此协议 | 核对供应商和模型再测试 |
| 代理待查 | 绑定记录和配置不一致、网关不可用或目录没有该模型 | 核对 Magpie 的 Agent 页面并复检 |
| 需要网关认证 | 本机模型目录返回 HTTP 401 或 403 | 核对网关设置，或在自定义 API 中提供该网关的有效密钥 |
| 系统凭据缺失 | 原来保存的通道没有可用密钥 | 重新保存一条有效通道，再删除旧通道 |
| 未找到 / 检测异常 | 没有找到 CLI，或找到了程序但未通过版本检查 | 检查安装路径和依赖，点重新检测 |

**检查与测试的区别**　应用启动、全局复检和单客户端复检都不会提交推理任务。部分 CLI 的版本、自检、账号或目录查询可能访问其服务端。测试需要确认，复检会清除过期的测试结果。检测不自动登录、不修改 Magpie 代理、不复制原厂账号令牌。

## 本机验证矩阵

“通过”表示对应 CLI 启动并通过指定协议收到了与随机短码完全一致的文本。代理验证使用本机 Magpie 授权的后端，不能据此推断该 CLI 的官方账号已登录。版本号由本机程序返回，以下名称链接指向相关项目或使用文档。

| 执行 Agent | 本机版本 | 允许外接的协议 | 真实代理短码测试 |
|---|---|---|---|
| [Codex](https://developers.openai.com/codex/noninteractive/) | 0.180.0-alpha.5.1 | OpenAI Responses | GPT-6.1-Sol 通过，另测本机账号通过 |
| [Antigravity](https://antigravity.google/docs/settings/?app=cli) | 1.6.4 | Gemini API | Gemini 4 Hydrogen 通过，客户端账号未登录 |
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

在“本机配置”里可复制 PowerShell 命令启动客户端或登录。完成后点击“检查登录与代理”。网页端登录、桌面应用登录与 CLI 登录有时相互独立。WorkBuddy 在本机调用随应用安装的 CodeBuddy 命令行入口，不能由桌面应用的在线状态推断其原生 CLI 账号已授权。

- Codex 通过 `login status` 查询账号，调用 [App Server 的模型目录](https://developers.openai.com/codex/app-server/) 读取可用选项，使用 `codex exec` 执行。本机模式忽略用户配置中的自定义供应商路由。需要使用 Magpie 时在应用内选择对应模型。
- Antigravity 使用 `agy models`，Gemini CLI 使用 `gemini models --output-format json`。它们是两个独立的执行环境。Gemini CLI 可能在没有可用凭据时仍能列出模型。
- Claude Code 查询 `auth status --json`，Grok Build 读取 `models` 的明确登录提示。MiniMax 和 OpenCode 只能提供部分供应商信息。状态命令没有明确结论时，程序只报告可观察到的配置证据。
- 其他客户端按能力使用版本检查、官方账号命令、配置文件存在性或试聊结果。DSH、ZCode 的本机通道使用客户端默认模型。指定具体后端时选择外接方式。客户端默认项可能跟随对应工具的配置变化，复现实验时优先使用明确的模型 ID。

### Magpie

参考 [Magpie 快速上手](https://usemagpie.ai/docs/zh/start)、[配置变更说明](https://usemagpie.ai/docs/zh/agent-drift)、[WorkBuddy 接入说明](https://usemagpie.ai/docs/zh/workbuddy) 和 [CodeBuddy 接入说明](https://usemagpie.ai/docs/zh/codebuddy)。

1. 在 Magpie 中配置供应商并保持本机服务运行。AgentsChat 读取 `MAGPIE_ADDR` 或本机状态快照中的网关地址，缺省使用 `http://127.0.0.1:3425/v1`。自动检查只接受 `127.0.0.1` 或 `localhost` 加有效端口。不会扫描局域网或尝试未知端口。
2. 启动时查询 `GET /v1/models`，校验供应商前缀和 `owned_by`。只有明确的 `供应商/模型` 会进入可选列表。`auto/模型` 只有在归属唯一且目录也提供对应的明确 ID 时才会解析。对话请求固定到具体 ID。
3. 读取 `~/.config/magpie/applied.json` 和 `~/.cache/magpie/agents-state.json` 中的已应用模型、网关地址、接入标记。针对常用客户端核对其本地配置。典型位置包括 `.codex/config.toml`、`.gemini/antigravity-cli/magpie-settings.json`、`.claude/settings.json`、`.dsh/profiles/*/cordis.patch.yml`、`.grok/config.toml` 及 WorkBuddy、CodeBuddy 的 `models.json`。数据格式以本机版本为准。配置位置或格式不同可能无法确认绑定，此时仍可手动选择目录中的明确模型。
4. 自动识别不改写这些文件。用户选择 Magpie 后，每次 CLI 请求会建立独立的临时配置。代理通道不导入 CLI 原有的账号凭据。网关仍需要用户拥有相应的上游授权。代理只是连接方式，本机账号登录状态独立显示。
5. 发送前再核对网关地址和目录。自动生成的绑定通道还会重查当前绑定。已显式添加、手工固定的模型不会追随自动路由变化。若模型下架或地址更换，则暂停该通道，保留历史。请重新检测并在新会话里选择可用通道。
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
- **Codex 与反重力**　在 Codex 的本机配置页批量选择可用的 Astra 和 Sol，在 Antigravity 页选择已绑定的 Gemini 通道。将 Codex 的 Sol 放在起草席，将 Gemini 放在审查席。实测目录提供 Hydrogen。Neon、Helium 的可用性取决于当前授权，程序不会把 Hydrogen 重命名成其他模型。

## 安装与维护

本机已有 Codex、Antigravity、DeepSeek Harness、Claude Code 和 WorkBuddy。为联调新增的 16 个客户端及其依赖安装在 `%LOCALAPPDATA%\AgentsChat\runtimes` 下，独立于项目发布包。没有把这些命令加入系统 PATH。应用可以自动找到上述目录，在终端中直接输入短命令则不一定可用。

| 目录 | 内容 |
|---|---|
| `node-runtime`、`npm` | 私有 Node 24.24.0 和 npm 包。包括 `@moonshot-ai/kimi-code`、`@minimax-ai/code`、`@qwen-code/qwen-code`、`@earendil-works/pi-coding-agent`、`@google/gemini-cli`、`@github/copilot`、`@xai-official/grok`、`@qoder-ai/qodercli`、`opencode-ai` |
| `zcode` | [ZCode 源码版本](https://github.com/zai-org/ZCode/tree/82a618d43999f50b22115cfba5d602ec2c6b9e8b) 构建的 `zcode.cjs` 和上游声明 |
| `zulu` | 独立的 `@comate/zulu` |
| `vibe`、`python` | Mistral Vibe 和独立 Python 环境 |
| `trae`、`cursor`、`perplexity`、`kiro` | 各厂商发布的 Windows CLI 文件。Kiro 使用提取并校验过签名的可执行文件，未进行机器级安装 |

换电脑时请按需安装对应客户端，不需要同时安装 21 个。发现顺序涵盖环境指定路径、用户常用安装目录、应用内置 CLI、PATH、npm 全局模块和上述本地目录。可以在启动前用进程级环境变量 `AGENTSCHAT_<大写客户端 ID>_CLI` 指定可信的绝对路径，仅接受 `.exe`、`.js`、`.cjs`、`.mjs`。例如 `AGENTSCHAT_ANTIGRAVITY_CLI` 或 `AGENTSCHAT_ZCODE_CLI`。指定了无效路径时，该客户端将显示未找到。不要把密钥放入路径。JS 入口需要 Node。

## 数据与执行边界

- 对话、模型 ID、显示名称与来源保存在 WebView 本地存储。清理本地数据会影响历史。凭据库条目与通道 ID、执行 Agent、认证类型和基址绑定。删除自定义通道同时清理对应密钥，已存在的历史对话仍可查看。
- 默认把用户消息、必要的上下文和上一步产物交给所选客户端。CLI 可能添加系统提示、工作目录信息和客户端自身的上下文。ZCode、Copilot 和 Zulu 的命令行参数中可能包含任务正文，本机有权限查看进程信息的程序可能看到这些内容。
- 外接模式在子进程中使用临时工作目录、环境和配置，部分 CLI 需要短暂将密钥写入临时配置。正常退出时回收。原生模式由客户端负责账号和会话状态。代理与自定义 API 不改写用户现有的 Agent 配置文件。CLI 自身的更新检查、日志、缓存和供应商侧留存遵循各自产品策略。
- Grok Build 的外接方式使用一次性本机端口和随机令牌。仅接受匹配当前模型、正文和系统指令的单次文本请求，过滤标题、仪表板摘要、附加机器信息和工具请求。上游须返回指定模型的完整文本。原生 Grok 账号模式仍受该客户端的附加请求行为影响。
- 本版的工具限制属于参数与会话级约束，不能替代操作系统沙箱。Perplexity 使用云端 Computer 临时会话，需要事先确认可将任务内容交给云端。
- 产品名称与图标用于说明兼容性。CLI 和网关是独立安装的软件，使用时应遵循相应供应商与订阅条款。发布包内授权说明见 [NOTICE.md](NOTICE.md)、[第三方许可](THIRD_PARTY_NOTICES.md) 和 [头像说明](ASSET_LICENSES.md)。
