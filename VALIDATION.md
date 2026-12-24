# AgentsChat 0.4.0 本机验证记录

**测试环境**　2026 年 12 月 24 日，Windows x64、WebView2、Tauri、Rust MSVC、Node 24，本机 Magpie。测试使用合成消息。没有将项目源码作为推理输入。客户端、版本和协议详见 [Agent 接入与代理检查](AGENT_GUIDE.md)。

## 代理与登录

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
| `npm run test:agents` | 6 项模型通道判断，另在 820、1440 像素宽度模拟完整界面，验证登录、代理切换和旧会话保护、凭据缺失、批量选模、测试消息隔离、同 CLI 多模型协作与重载 |
| `npm run test:portraits` | 820、1280 像素窗口中的 16 个形象与七种尺寸 |
| `cargo test --release --features custom-protocol --manifest-path src-tauri/Cargo.toml --bin crewvela` | 10 项 Rust 测试 · CLI 识别、代理配置、模型归属、回环地址、认证和响应解析 |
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
