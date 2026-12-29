# AgentsChat 多智能体协作改造与验收记录（P0–P2）

[实施记录](#实施记录) · [本地复测](#本地复测) · [回退方法](#回退方法) · [原方案](#原方案与验收依据) · [验收矩阵](#验收矩阵) · [项目协作指南](../PROJECT_GUIDE.md)

**八项改造已在 Windows 桌面项目工作流中实施。** 重启后按新候选重新核验，断线后先查原轮回执，能定位的缺陷按依赖范围返工。短交接和模块负责人默认关闭。普通单聊和旧版 CrewVela 调度不使用这套流程。

## 实施记录

下表按实际提交顺序列出八个回滚点。每项均在通过对应的宿主或前端测试后单独提交、推送并核对远端版本。早期提交之后还有单独的回归修正，排查问题时请一并查看。

| 范围 | 主提交 | 已实现的行为与复测重点 |
|---|---|---|
| P0-1 交付版本 | [`f0f777c`](https://github.com/ayacyann/AgentsChat/commit/f0f777ccf32c7f6e561c151b9e48653c66b57efe) | 任务、尝试、验收条件和候选分别标识。恢复时重新验证所有已启用的任务，旧结论仅供查阅。测试、预览、验收按当前快照核对，外部改动会拦截写入。 |
| P0-2 消息回执 | [`2276f5a`](https://github.com/ayacyann/AgentsChat/commit/2276f5a9ef397fa91a4875452512789809f85a24) | SQLite 按原轮、房间、项目与正文指纹核验消息，保留首次发送时间和后继计划。重复、冲突、待核与指导采用状态分别处理。 |
| P0-3 局部返工 | [`c32c06e`](https://github.com/ayacyann/AgentsChat/commit/c32c06ea11c2a20082373a9c2a80e9c2a5056949) | 只自动修订已定位的缺陷，重建受影响的共享写入链，保留无关结果。关闭、零预算、证据不足或责任未明时保留现场。主控代写需要用户授权。 |
| P1-1 独立审查 | [`5d1a51d`](https://github.com/ayacyann/AgentsChat/commit/5d1a51d2cf888df1503ae198263f57ee621c9e53) | 核对实际贡献者和审查证据，区分自检、独立结论和来源相关性。批准阶段可设必测反例，宿主核对授权源文件和真实运行记录。 |
| P1-2 事件复核 | [`682ae52`](https://github.com/ayacyann/AgentsChat/commit/682ae521eafb63ae82c38e3006697e2a37806657) | 本机心跳和无输出提醒不触发推理。明确阻塞合并后再请求主控，暂停、停止或事件过期时拒绝迟到指导。 |
| P1-3 用量 | [`169b1c4`](https://github.com/ayacyann/AgentsChat/commit/169b1c463f77145a6eaf2d84cfcf45c324f333cd) | 按调用记录请求、用途、尝试、实际用量与缺口。按成员和用途汇总，费用须有模型、缓存口径和版本化价格依据。 |
| P2-1 决定与交接 | [`55c8e7f`](https://github.com/ayacyann/AgentsChat/commit/55c8e7fa0970caafa492556773350ee8a6121be3) | 由用户确认、修订、撤销和勾选版本。核对项目、房间、成员和权限。宿主状态与人工补充分开保存，短交接需主动选择。 |
| P2-2 模块协作 | [`784527e`](https://github.com/ayacyann/AgentsChat/commit/784527e20052ca191aebb047654ec728e974eeb7) | 默认关闭。组内末项执行者承担接口核对，独立审查覆盖当前全部子交付。父子暂停分开生效，分组依赖按当前计划重算。可选 JSON 索引核对。 |

**后续回归记录。** [`9bcee05`](https://github.com/ayacyann/AgentsChat/commit/9bcee0513398b0ba4f545f854ffb431ac189ab57) 修正基线中两条过期的桌面测试断言。[`71cae33`](https://github.com/ayacyann/AgentsChat/commit/71cae33720c3f8712e5928383a0c6cb81cdeb945) 校正修订和恢复提示。[`4506bd7`](https://github.com/ayacyann/AgentsChat/commit/4506bd77ecb2edb07296633397bddb18ef339b26) 修复活跃回执被挤出显示列表后无法更新的问题，并核对损坏记录和存储写满时的行为。[`2c56991`](https://github.com/ayacyann/AgentsChat/commit/2c56991638fa8dd74935a85dce2101c875dfaa7f) 和 [`f196820`](https://github.com/ayacyann/AgentsChat/commit/f1968206d7b7bc6c070859f0e0b3917e928610de) 增加真实旧版升级和跨进程回归。[`37ca6bb`](https://github.com/ayacyann/AgentsChat/commit/37ca6bb14d05179e832ec94c036769c862ca8dd8) 修复供应商设置页的侧栏拖动条遮挡问题。

### 实测结果与边界

| 场景 | 观察到的结果 |
|---|---|
| 从改造前的 EXE 升级 | 用 [`f8857de`](https://github.com/ayacyann/AgentsChat/commit/f8857de255ccee4f0c449df6d9c7a70c64a900dc) 构建旧版并生成六项待批计划。新版使用同一测试配置目录重新打开，逐项比对旧字段，六个任务均有唯一标识。批准前新增推理为 0，无候选和旧验收授权。 |
| 重启后生成不同候选 | A 为 `AAAA`，B 为 `BBBB`。重启后重新执行交付、测试解读、审查和总结。旧预览和应用请求均被拦截，原文件保留 `BASE`，确认 B 后才写入 `BBBB`。 |
| 追加消息及后继计划 | 并发和顺序重放仅修订一次。同 ID 不同正文被拒。重启后可查原处理结果和唯一后继运行，再次提交旧请求的额外调用为 0。用 SQLite 页数上限模拟写满，未登记的新请求被拒，已登记记录仍可读取。 |
| 组合交付 | 模型故意放行多出一项的索引，宿主拦截。两份导出各执行 1 次，索引、测试解读与集成审查各 2 次，总结 1 次。若审查员同时要求人工裁决，保留两个问题，自动修订 0 次。 |
| 诊断、用量与空闲复核 | 只读诊断保留 1 通过、2 失败的测试记录，没有写入。三次无变化的心跳未发起推理。用量样例 10 次中已知 7 次，缺失 3 次单列。 |

- 验证对象为 Windows 桌面项目。真实 WebView2、SQLite、临时项目、本机测试进程和文件写入配合本地固定模型答复。没有使用真实供应商额度，也没有执行涉及账号目录探测、第三方安装或在线模型的三个可选 Rust 用例。
- 重启采取保守重验，可能再次消耗额度。无法在原生通道核实的投递保留待核，本机去重无法证明远端只计费一次。用量统计以通道能明确归属的字段为限，费用是估算值。
- 高风险识别依靠已知操作和关键词，不保证识别所有业务风险。反例核验支持指定的 Node、Python 和 Cargo 运行记录，测试断言是否真正覆盖业务要求仍需审阅。JSON 索引检查仅适用于批准的相对路径字符串数组。任意跨模块行为仍需安排相应的集成测试。
- 保留一层分组和按需短交接。此次未做递归派发、自动筛选长期记忆、真实计费对账或大规模效率对比，固定样例的执行次数不能推算长期节省比例。

### 本地复测

在 Windows PowerShell 中从仓库根目录执行。依赖准备见[构建与复测](../README.md#构建与复测)。使用单独的测试数据目录，桌面场景按顺序运行，避免多个进程同时抢占调试端口和截图目录。

```powershell
npm run tauri -- build --no-bundle
if ($LASTEXITCODE -ne 0) { throw "EXE 构建失败" }
$env:AGENTSCHAT_TEST_EXE = (Resolve-Path 'src-tauri/target/release/AgentsChat.exe').Path

cargo test --manifest-path src-tauri/Cargo.toml --bin crewvela --locked
if ($LASTEXITCODE -ne 0) { throw "宿主测试失败" }
cargo test --manifest-path src-tauri/Cargo.toml --bin crewvela --locked collaboration::tests::local_test_runners -- --ignored --exact
if ($LASTEXITCODE -ne 0) { throw "请检查 Python、npm 和 Cargo 测试器" }
npm test
if ($LASTEXITCODE -ne 0) { throw "Node 回归失败" }
foreach ($suite in 'test:agents', 'test:project-ui', 'test:project-recovery', 'test:project-desktop') {
    npm run $suite
    if ($LASTEXITCODE -ne 0) { throw "$suite 失败" }
}
foreach ($scenario in 'receipts', 'repair', 'review', 'pulse', 'brief', 'modules', 'sequenced', 'diagnostic', 'web', 'deck') {
    npm run test:project-desktop -- "--$scenario"
    if ($LASTEXITCODE -ne 0) { throw "$scenario 失败" }
}
```

本次宿主默认测试通过 110 项，另单独通过 1 项本机测试器用例。全仓 Node 测试通过 449 项。项目界面覆盖 820、1100、1440 像素及 40 套主题选择。运行 `test:project-recovery` 时，若已设置 `AGENTSCHAT_LEGACY_EXE` 指向旧版 EXE，会先用旧版保存计划，否则验证同版重启。跨版本验证时，两个 EXE 必须来自不同构建，分别放在各自目录。

### 回退方法

先处理仍在写入的任务，核对临时预览与项目文件，保留本机记录和用户改动。只需停止使用某个可选功能时，可先关闭对应设置。若需撤回已推送的代码，在独立分支使用 `git revert <提交号>` 创建反向提交，先检查依赖该项的后续改动。整批回退按从新到旧的顺序处理，再运行对应版本的测试。请勿通过删除回执库来重发待核消息。Git 回退不会撤销已写入的业务文件、模型费用或本机数据更新。

## 原方案与验收依据

下文保留 [`75feb01`](https://github.com/ayacyann/AgentsChat/commit/75feb0195c46559e1d1ff249ddceeb6ac7b7f0ca) 的设计讨论。「现状」与带行号的源码引用对应改造前的 [`f8857de`](https://github.com/ayacyann/AgentsChat/commit/f8857de255ccee4f0c449df6d9c7a70c64a900dc)，实际操作及限制请以上方实施记录和[项目协作指南](../PROJECT_GUIDE.md)为准。

> [项目首页](../README.md) · [现有工作流与用户操作](../PROJECT_GUIDE.md) · [文件写入锁评估](agents/README-agent-write-lock-evaluation.md) · [实施顺序](#实施顺序与回退) · [验收矩阵](#验收矩阵)

**建议先解决三件事。重启后按新候选重新验收，断线后避免重复投递，一个成员出错时只重做受影响的工作。** 三项都可以在现有 Rust 调度器和项目任务卡上分步实现。首版保留模型池、候选文件、人工确认写入和测试授权流程，不引入独立守护进程。

| 优先级与方向 | 最小可交付结果 | 可行性与主要限制 |
|---|---|---|
| [P0-1 交付版本与审查证据](#p0-1-交付版本与审查证据) | 一眼看出哪一版通过了哪项检查，恢复后旧结论不放行新内容 | 高。先保守重验，再做精确复用 |
| [P0-2 消息去重与原轮核验](#p0-2-消息去重与原轮核验) | 同一消息只生效一次，丢失响应时先查记录 | 同进程高，跨重启中等。外部执行结果可能无法查询 |
| [P0-3 局部返工与失败分类](#p0-3-局部返工与失败分类) | 只修复有问题的部分，复验受影响的结果 | 中等。需补齐隐含依赖和同文件多次修改的历史 |
| [P1-1 独立审查与反例测试](#p1-1-独立审查与反例测试) | 区分自检与独立审查，高风险任务有可核验的反例 | 高。缺少独立成员或测试条件时要如实标明 |
| [P1-2 事件驱动的心跳复核](#p1-2-事件驱动的心跳复核) | 进度照常刷新，相同状态不反复请求主控 | 高。必须分开计算本机检查和模型调用 |
| [P1-3 Token 与成本统计](#p1-3-token-与成本统计) | 用户能按任务和用途查看已知用量及数据缺口 | 分渠道可行。不同运行端提供的数据粒度不同 |
| [P2-1 项目决策与任务交接](#p2-1-项目决策与任务交接) | 新会话能说明当前约束、未决事项和下一步 | 人工确认的短记录可行性高，自动筛选需对照验证 |
| [P2-2 多级负责人协作](#p2-2-多级负责人协作) | 多模块可分组协调，单个任务仍可直派 | 一层分组可行。动态递归拆分会增加授权、调度和成本风险 |

## 用一个例子看改造后的行为

沿用仓库的 [parallel-math 样例](../examples/parallel-math/arithmetic.test.mjs)。甲写加法，乙写倍增。假设乙误把「乘以 2」写成「加 5」。单测给 5，两种实现都返回 10。集成用例先计算 13 加 8，再倍增，结果会从期望的 42 变成 26。

| 关键时刻 | 用户应看到什么 | 宿主如何处理 |
|---|---|---|
| 集成测试失败 | 期望 42，实际 26，尚未定位责任 | 保留失败版本和实际测试记录，不凭最后一个提交人分派返工 |
| 单独验证倍增 0 得到 5 | 乙的实现不符合「0 倍增仍为 0」 | 反例确认后，在允许修订时只派乙修复，保留甲的有效结果 |
| 乙已开始修复但尚未交付 | 旧版结论已失效，等待新候选 | 立即暂停受影响的验收。迟到的旧版通过记录只进历史 |
| 新版送审 | 甲第 1 版和乙第 2 版，集成测试及反例分别列出 | 按原权限重新请求外部测试授权，核对新组合，独立审查后交用户确认 |
| 期间发生断线 | 展示原消息处理状态、待核事项及下一步 | 查原记录，避免再发一次修复请求。若进程已退出，则按恢复规则重建候选 |

这里的「保留甲」适用于同一进程中甲的候选仍在且输入未变。重启后如果候选正文已丢失，仍需重新生成。这个区别决定了第一版能够节省多少重复工作。

## 现有架构与改造边界

桌面入口由 [main.rs](../src-tauri/src/main.rs) 加载 [workbuddy.rs](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/workbuddy.rs#L130) 注册的 `flow_*` 命令。以下范围限定为桌面版「项目」工作流。普通单聊、旧版 CrewVela 的多智能体模块和外部工具的原生会话保持原有行为。

| 现有环节 | 可以复用的能力 | 后续需要补充的判断 |
|---|---|---|
| [计划校验](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/plan.rs#L114) 与 [调度顺序](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/order.rs#L56) | 校验阶段、成员、路径和前置任务，按同组顺序调度 | 哪些结果实际依赖了哪份输入，哪些任务只是排队等待 |
| [权限交集](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/types.rs#L147) 与 [并发限制](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/limits.rs#L35) | 项目、阶段、成员、任务和路径共同限制操作。项目任务受账号与读写冲突约束 | 改派、恢复、返工和新增负责人都要重新验证，不能继承原成员权限 |
| [候选文件](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/workspace.rs#L573) 与 [测试副本](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/checks.rs#L81) | 冻结基线，暂存改动，宿主按预设方式检查，用户确认后应用 | 记录每项检查实际使用了哪些字节、依据和作者 |
| [运行状态](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/types.rs#L383) 与 [本机历史](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/main.tsx#L1066) | Rust 管理活跃执行，前端保存项目、房间和公开记录 | 历史用于展示。是否能继续、是否能验收由宿主按当前事实判定 |

### 八项改造共用的标识

建议沿用现有字段，只给缺少可靠对应关系的对象增加标识。下表中的拟议字段由宿主生成或校验，模型只能提出建议。

| 要回答的问题 | 现有表示 | 建议约定 |
|---|---|---|
| 哪一轮、哪个任务 | `View.id` 和列表序号 | 沿用 `View.id` 作为 `runId`。增加稳定的 `taskId`，恢复时记录来源运行。重排不换身份，重新规划不凭同名继承任务 |
| 哪次执行、哪次调用 | `Cell.attempt`、`View.round`、`calls` | 区分任务执行尝试、业务返工次数和每次模型调用的 `callId`。一次执行可能含补读和格式补交等多次调用 |
| 哪个版本有效 | `View.version`、`afterTest` | 保留界面操作版本。另记验收条件版本 `specVersion`、候选快照 `snapshotId` 和证据 `evidenceId`。暂停或刷新不改变候选版本 |
| 哪条消息产生了效果 | `AppendMessage.id` | 同一次投递沿用 `messageId`，明确的新尝试生成新 ID 并关联旧 ID。运行端能返回原生轮次时另行保存 |
| 谁做的、谁审的 | 成员序号、显示名与路由 | 固定本轮成员身份及连接绑定，记录各版本贡献者和审查者。席位调换、重命名或相同模型名不能改写历史归属 |

**状态分开显示。** 「运行结束」「检查通过」「独立审查通过」「用户已验收」「文件已写入」分别记录。只读诊断可以完成报告并保留测试失败事实。遇到阻塞时，任务卡显示原因、当前处理人、解除条件和恢复位置。

**依赖关系。** P0-1 提供版本和证据，P0-2 处理请求和回执，两项可并行。P0-3 需要二者共同保证返工对象正确且不会重复派发。P1-3 可先采集调用基线，再验证 P1-2 的节省。P2 沿用这些标识和判定，不另设一套执行状态。

## P0 先保证结果可靠

### P0-1 交付版本与审查证据

**现状与风险。** [Run::resume](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L131) 会重新获取目录锁并校验计划。写文件任务重跑以重建内存候选，只读任务在位置、阶段、标题相符时可保留已完成状态。[派发循环](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L621)只处理待执行和排队任务。因此可能出现旧版审查和总结被沿用到新版候选的情况。宿主测试另有[阶段入口](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L841)，应分别核对实际测试与模型解读是否有效。

**建议分两步修改。**

1. **先消除误用。** 在 `Run::resume` 中把依赖重建内容的审查、测试解读和总结重置为待执行。历史答复保留并注明来源。旧记录没有依赖依据时，所有可能受影响的结论都重验。未受影响的只读分析只有在能验证其输入时才复用。
2. **再精确复用。** 在 [Workspace::stage](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/workspace.rs#L755) 成功后记录实际内容版本。按规范化路径稳定排序，用明确区分文件边界的清单记录基线、缺失标记和候选字节摘要。测试、审查和汇总分别冻结各自的输入清单。返回时核对运行、任务、尝试、验收条件、输入快照和执行者，任何一项已过期就只留历史。
3. **在写入前再次核对。** [确认请求](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/RunPanel.tsx#L786)随现有运行 ID、操作版本一起提交用户看到的 `snapshotId`。后端在进入写入操作前比对当前快照及验收条件。发生变更就返回新差异供复核，不能将旧确认移到新版本。

**难点与处理。**

- **只看改动文件会漏掉测试依赖。** 外部测试副本还可能包含其他许可文件。让 `checks::material` 在复制时记录实际输入、检查方式与必要环境信息，扩展 [Proof](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/types.rs#L358)。目录或依赖变化无法排除时重验。静态检查、运行测试和人工体验分开。PPTX 对最终文件字节取摘要，另标出审查员看到的是文本预览。
- **旧结论可能晚到。** 任务重开时立即冻结依赖它的验收，即使还没有新候选。派发时记录任务尝试号和输入版本，返回时先核对再暂存产物或发布结论。只比较任务所依赖的输入，避免无关成员并行交付导致有效结果被误拒。
- **预览与验收容易混淆。** [RunPanel](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/RunPanel.tsx#L723) 目前把进入 `preview` 和实际预览写入合并显示。建议按 `previewWritten` 区分「待验收」和「已写入本地预览」。[预览写入](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L443)须核对授权与当前候选，不能自动转为已验收。[最终应用](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L411)再核对规定的必验项、用户确认的快照和磁盘基线。必验项未满足时禁止最终应用。需要预览才能完成人工验收时，保留单独确认的预览入口。可选未验项单列，没有测试阶段的工作流不额外强制运行测试。
- **预览后文件已落盘。** 预览期间如需返工，先核对并安全撤回原预览。外部编辑、回滚失败或重启丢失备份时保留现场并提示人工核对。单靠内容摘要无法还原原文件。

**通过条件。** A 版通过后退出，恢复时产生不同的 B 版。即使名称、位置与文件长度相同，B 版也要重新验证。旧的确认窗口不能应用 B 版，新的用户确认仍须经过现有文件检查。

### P0-2 消息去重与原轮核验

**现状与风险。** 有三处需要放在一起验证。

- [前端追加入口](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/main.tsx#L941)发送 `message_id` 和 `sent_at`。[flow_message](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L573) 使用 Tauri 默认命令参数映射，按本仓库[锁定的宏版本](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/Cargo.lock#L5484)应核对 `messageId` 和 `sentAt`。两个参数均可缺省，若未匹配，后端可自行生成 ID 和时间。在真实 WebView 里发送固定值，分别核对回执 ID 和[用户消息时间](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L610)。回执生成时间与用户发送时间允许不同。
- [追加互斥](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L589)限制同时处理的消息数，[终态保护](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L177)阻止旧状态覆盖终态。现有逻辑没有在再次调用主控前拦下已处理的同 ID 请求。视图只保留最近 50 条追加回执。
- [前端队列恢复](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/RunPanel.tsx#L658)可能把距发送已满 120 秒且仍处于处理中的请求重新排队。队列以[房间 ID](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/main.tsx#L1403) 保存，同一房间会进入下一轮。仅靠正文相同或时间接近，无法判断消息是否已执行。

**建议修改。** 统一使用 `messageId` 和 `sentAt`。在[新建、载入和恢复运行](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L531)时补充项目与房间标识，由后端绑定到具体运行及已校验的项目根。每条消息入队时固定来源项目、房间、原 `runId`、`messageId`、正文指纹和发送时间。切换房间或进入下一轮不改投递目标。

以 `messageId` 为唯一键，首次登记时绑定目标和正文指纹。宿主在追加对话、修改计划或调用模型之前原子登记处理权。回执既要表明主控是否已处理，也要表明指导是否已被后续任务采用。已入队的指导不能显示成已完成的改动。

| 收到的情况 | 后端动作 | 界面与重试 |
|---|---|---|
| 新 ID | 记录待发送，再由唯一处理者发起调用 | 展示已排队、处理中和最终结果 |
| 同 ID、同正文 | 返回现有进度或原回执，不重新入队 | 刷新原条目，保留原发送时间 |
| 同 ID、正文或目标不一致 | 拒绝冲突，不修改原记录 | 请用户核对原请求 |
| 已发送但响应丢失、重启后未知 | 标为待核，查询原运行与请求记录 | 自动查询原轮回执。超时不自动重发或换模型 |
| 已确认失败或停止，用户选择「重试」 | 核实没有仍在执行的旧请求后新建 ID，关联原消息 | 保留旧终态，新尝试单独显示 |
| 旧轮回执、取消后的迟到成功 | 仅补充对应历史，不向新轮注入指导 | 保留当前状态，必要时提示有待核结果 |

**难点与处理。**

1. **同一操作可能跨两次调用。** [结束后的续聊](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/main.tsx#L1050)还会创建下一轮计划。把「原消息已处理」和「后续计划已创建」分开记，后续建计划请求携带原消息 ID，创建前查重并保存唯一的后继运行 ID。确认第二步未执行时只补该步。第一步结果不明时禁止用 `route_chat` 另发同一要求。
2. **应用退出后内存记录消失。** 第一阶段在 `Run` 保存独立的处理记录，展示列表淘汰旧条目时仍可查重。跨重启可复用[现有 SQLite 依赖](../src-tauri/Cargo.toml)，在应用数据目录保存最小记录。发送前持久化意图，成功后登记结果引用。数据库事务不跨网络等待。若只完成内存版，重启后无法确认是否发送的旧消息一律待核。
3. **远端执行无法和本机写入同时提交。** [Codex 通道](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/agents/codex.rs#L153)已有线程、轮次和正常终态核验，可向上提供关联信息。对没有原生查询能力的通道，仅承诺本地不重复推进。查不到结果时明确告知可能已执行或计费，禁止把未知当作未发送。

**通过条件。** 并发提交、顺序重放、切换房间后返回、回执被挤出最近 50 条等情况下，同一请求只生效一次。分别统计用户消息条数、主控请求次数、计划修订次数和后继运行数，不能只看界面是否去重。

### P0-3 局部返工与失败分类

**现状与风险。** [设置页](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/Editors.tsx#L858)允许关闭普通验收修订。[调度代码](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L891)把测试失败、审查退回及部分执行错误归入同一个分支，`repair` 在该分支只影响提示词。回退会从最早的前置写入阶段或当前阶段重置后续启用任务。达到上限后可能转给主控。[现有用户指南](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/PROJECT_GUIDE.md#L26)还约定运行故障可单独处理，改造时需保留这种区分。

**建议先落实开关，再缩小范围。** 把 [one_stage 的结果](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L687)从拼接文字改为包含失败类型、任务 ID、证据、路径和可恢复步骤的结构化记录。保留同一阶段的全部已知问题。优先处理取消、权限失效、交接不完整和投递不明，解决后再判断是否需要返工。宿主依据检查结果、协议和当前授权选择动作，模型给出原因与候选修复范围。

| 原因 | 建议动作 | 计次方式 |
|---|---|---|
| 已定位的实现缺陷 | 开启修订且有额度时退回原作者。关闭时保留失败报告并停止自动修订 | 实际启动修复时计一次业务返工 |
| 缺少测试工具、测试条件或证据 | 显示缺口，补齐后只重验原交付。外部测试再次请求授权 | 不占业务返工次数 |
| 标准矛盾、需要扩权或无法确定责任 | 由主控说明冲突，用户决定变更范围。基准更新后重审 | 澄清不计返工 |
| 已确定的运行故障、格式不合规 | 保留单独的有限技术恢复和格式补交，记录原因与用量 | 单独限次，仍计真实调用 |
| 交接不完整、取消、权限失效、投递结果不明 | 停止相关派发，分别进入拆分、取消、重新授权或待核 | 不转给主控绕过限制，不自动补发 |
| 只读诊断发现测试失败 | 继续获准的分析与报告，保留失败事实 | 不创建写入或修订任务 |

**如何确定返工范围。**

1. 从已核实的失败任务或产物出发，沿实际数据依赖向后查找。包括显式依赖、读到的文件版本、实际接收的上游消息、共享接口、测试、审查及总结。排队顺序和同账号等待不构成数据依赖。
2. [worker::context](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/worker.rs#L115) 当前会带入同阶段及更早阶段已完成的公开结果。第一版应按实际发送清单记录依赖，不能只看 `after`。无法证明独立时，扩大到受影响阶段及其下游，说明扩大原因。
3. 先冻结旧结论，等相关写入停止后再复核文件、权限、固定成员和依赖。若多个任务接续编辑同一文件，[候选区](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/workspace.rs#L755)仅保留最终内容。没有可信中间版本时，从冻结基线重放该文件的写入链，避免把旧补丁二次应用。其他独立文件不回退。
4. 优先沿用原执行成员和审查成员，保留可用的公开上下文。更新后按影响范围复验。即使只重做一个模块，项目级集成检查仍按完整新组合执行。

**预算与接管。** 建议调整[当前自动接管分支](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L935)，保留现有 `maxRollback` 的 0–8 范围和默认 2 次，继续作为整轮自动修订上限。同一批修复只扣整轮一次，另记各任务实际返工次数，避免拆分任务放大预算。关闭修订、上限为 0 或预算用尽时，普通验收失败只生成带限制的报告并等待处理。若用户另行确认由主控代写，需重新校验分工和权限，并由其他符合条件的成员独立复验。主控接管不重置次数。

**通过条件。** 两个独立模块仅一个失败，正常运行中正确模块的生成次数保持为 1。关闭修订时普通退回不再产生写入调用。交接截断、缺工具和测试断言失败分别走对应路径。

## P1 提高审查质量并控制调用成本

### P1-1 独立审查与反例测试

**现状。** [规划指令](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/skills/agentschat-planner/SKILL.md#L10)优先选择未写对应文件的成员。[independent_review](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L54) 能识别主控接管后的自审，但常规路径没有逐项比对产物作者。[审查协议](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/worker.rs#L71)依赖 `approved` 和 `summary`。现有 [Answer](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/worker.rs#L42) 拒绝未知字段，若只改提示词让模型返回新字段，旧解析器会拒绝答复。

**建议修改。**

1. **派发前定义标准。** 保留 `Task.accept` 的文字说明，另加可选结构化字段。普通任务沿用简短可判定条件。权限、数据兼容、并发写入或跨模块契约变更等高风险任务，增加必测条件、反例输入、期望结果和证据来源。批准页允许调整。对系统可识别的高风险操作，不能仅凭模型标记降级。
2. **按实际作者核验独立性。** 计划阶段预检，审查派发和返回时复核。记录本版各文件的贡献者集合，包括接续修改与主控代写。新建独立审查上下文，提供已确认要求、相关决定、完整交付差异和实际测试记录，隔离作者的试错对话。同一成员换席位、改名或重新开会话仍是自检。不同成员用同款模型时注明来源相关性，不宣称模型多样性。
3. **升级审查结果。** 先让解析器兼容旧版二字段回复，再同步规划模板、审查提示、补交提示和展示。新版输出「通过／返工／需裁决」、问题所在的任务与文件、复现条件、证据引用和未验证项。宿主核实引用属于当前版本。旧回复缺少必需证据时仅作意见，不能凭一句「通过」补齐。
4. **反例由宿主验证。** 继续使用[预设测试器](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/checks.rs#L18)。审查员可建议反例，不能直接指定可执行命令。需要新增测试文件时，由获准的执行者在允许范围内提交，再由用户授权测试。临时副本能隔离常规文件改动，仍需遵守[本机测试边界](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/PROJECT_GUIDE.md#L219)。

**难点与处理。** 单成员项目或所有成员都参与了写入时，显示「仅自检」并允许提交带限制的报告。若用户已要求独立通过，保留候选并等待补充审查人。固定成员与独立性冲突时在批准前提示。默认不自动添加成员、切换账号或放宽权限。首次审查独立进行，返工后可由原审查员按新快照复验。

**通过条件。** 用脱敏的旧版会话样本验证兼容性，样本应真实缺少新增字段。另放一份只改版本号的新版样本作为对照。即使常规测试全过，漏掉真实旧格式时也不能把兼容性标成已验证。

### P1-2 事件驱动的心跳复核

**现状。** [本机探测](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/live.rs#L14)默认每 10 秒进行，[无新输出提醒](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/monitorState.ts#L8)默认 360 秒，成员主动汇报以 180 秒为基准[按任务规模调整](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L522)。[heartbeat_review](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L409) 按耗时和公开状态生成汇报，写入会话，在满足条件时通过 `ask` 调用主控。这类复核也消耗 [64 次调用额度](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L74)。

**建议修改。** 保留现有进程检查、实时输出、无输出提醒和关闭汇报的选项。把「刷新进度」与「让主控作判断」分开处理。

| 事件 | 本机动作 | 主控调用 |
|---|---|---|
| 只增加了耗时、心跳次数或流式字符数 | 更新进度，不写进成员长期上下文 | 0 次 |
| 首次长时间无输出 | 显示提醒和最近可见状态 | 默认 0 次，不判定故障 |
| 新证据、首次出现明确阻塞、到达约定复核点 | 按任务、尝试、事件类型和证据版本合并 | 需要决定时最多 1 次，已有阶段审查可处理时不重复调用 |
| 用户追加要求 | 走 P0-2 消息通道 | 同一操作不再触发额外心跳复核 |
| 暂停、取消、完成或等待测试授权 | 继续更新事实，暂停新自动动作 | 0 次，不用心跳恢复任务 |

**难点与处理。** 只按有业务含义的状态变化判断是否需要再次复核，忽略时间戳和进度字数。同一阻塞解除后再次出现，分配新的事件序号。主控忙时合并待办，空闲后复核事件是否仍有效。复核前尝试取得项目并发名额，取不到时只登记待办，避免成员等主控、主控又等成员释放名额。迟到的指导只对原任务和原版本有效，不能混入下一轮。现有 [Monitor 设置](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/Monitor.tsx#L145)中的汇报间隔可保留为检查点间隔，设为 0 时关闭主动汇报复核，保留计划中的正式审查。

**通过条件。** 用可控时钟模拟三次只有耗时增长的汇报，主控调用增量为 0。同一阻塞重复上报只触发一次决定。暂停后收到旧复核答复，恢复时不重复注入。

### P1-3 Token 与成本统计

**现状。** 项目推理经 [routes::infer](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/routes.rs#L210) 返回公开文本。部分[追加指导](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L731)直接调用推理入口，不经过 `ask`。因此 `View.calls` 反映特定路径的限额计数，不能拿来计算账单。已有 [WorkBuddy 单聊返回值](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/workbuddy.rs#L124)中的总量也无法覆盖所有项目通道。

**建议从调用明细开始。** 在项目推理入口给每次调用分配唯一 `callId`，用独立的用量记录接收通道报告，保留现有文本返回接口。记录所属运行、任务、尝试、成员、用途、通道、请求模型、可核实的实际模型、耗时、结果和来源提供的用量。用途区分规划、执行、补读、格式补交、返工、审查、主控复核和汇总。本机校验拒绝的请求单列，不能计入已发送次数。界面第一版在任务详情列出按成员及用途汇总的用量、覆盖率和缺失项。

| 数据来源 | 拟修改位置 | 防止误计的规则 |
|---|---|---|
| 直连 JSON 与流式响应 | [generation::Decoder](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/generation.rs#L126) | 在空 `choices` 提前返回之前读取可识别的用量。区分增量与最终累计，不累加重复尾包 |
| 本机 CLI 与中转 | [事件解析](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/agents/events.rs#L49)、[Codex 轮次](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/agents/codex.rs#L137)、[中转响应](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/agents/relay.rs#L213) | 仅提取当前调用可定位的字段。中转和客户端同时报告时选定一个可信来源，避免双计 |
| 失败、取消、断流或缺少数据 | [推理入口](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/routes.rs#L210)与任务卡 | 保留已知消耗，未返回部分标「未知」。不得为获取用量额外发送一次推理 |

**难点与处理。** 各项用量允许缺省。没有单次数据，只有会话累计量时，在同一会话、同一统计口径下取相邻有效记录之差。计数重置或无法归属时标为未知。仅当通道明确缓存读包含在输入内，才计算「非缓存输入 = 输入 − 缓存读」。若输入为 10,000，其中缓存读为 8,000，非缓存输入为 2,000。若只报告总量，其他字段保持未知。价格、币种或计费口径不完整时仅展示用量。有价格表时记录其生效版本并标注估算。新增用量记录不保存提示词、凭据、原始响应或隐藏思考。

**通过条件。** 同一调用的最终用量重复返回、页面重连、任务重审均不重复累计旧调用。重审真正产生的新调用单独入账。十次调用中只有七次提供用量时，展示「已知合计，覆盖 7/10 次」，不能把另外三次当作免费。

## P2 先验证交接质量，再扩大团队

### P2-1 项目决策与任务交接

**现状。** [成员上下文](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L210)按显示名与路由 ID 区分，[同房间续聊](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/main.tsx#L1039)会合并多轮公开历史。[项目派发](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/dispatch.rs#L103)检查历史和当前请求的总长度，超过 18,800 个字符会阻断。增加历史条目可能使下一次派发更早触及上限。

**建议从两类可编辑记录开始。** 先在项目房间提供「已确认决定」和「当前交接」两个视图，保存在应用数据中。无需在用户的项目目录自动创建文件。

| 记录 | 何时更新 | 最小内容 |
|---|---|---|
| 项目决策 | 用户确认、修订或撤销决定时 | 适用项目与模块、决定、理由、明确否决的方案、来源、版本、是否已被替代 |
| 任务交接 | 交付、返工、阻塞、换人或中断时 | 任务与版本、已完成部分、负责人、证据引用、未决风险、下一步、尚缺资料 |

**如何接入。** 在[生成计划参数](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/schema.ts#L851)和[恢复分工](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/recovery.ts#L92)中传递所选记录的引用与版本。宿主核对项目、房间、授权范围和数据来源，在派发前展示将带入的决定。聊天中模型提出的建议只能进入草稿。交接中的完成状态以宿主记录为准，人工补充说明单独展示。决定变更后，依照 P0-1 重新判定受影响的验收依据。

**难点与处理。** 保留原有公开历史和完整交接保证。首版只在用户明确选择新交接方式时使用短记录，保留当前任务必须收到的完整原文、证据和授权范围。放不下时请求拆分，禁止静默摘要替换。跨项目默认不可见，跨房间仅共享明确标为项目级的决定。移除成员、撤销来源或切换通道时重新核实可见范围。旧记忆不授予写入、测试或改派权。

**通过条件。** 空白会话只拿获准的交接材料，能复述现行决定、已否决方案及理由、负责人、关键限制和下一步。刻意缺一项时能指出未知。用两个同名项目测试隔离。若仍漏掉强制约束，保留原交接方式，暂缓自动筛选。

### P2-2 多级负责人协作

**现状。** [Spec::validate](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/types.rs#L154) 支持 1–12 名成员、1–10 个阶段、项目并发 1–16、账号并发 1–16，主控固定为首位，旧配置缺失并发字段时默认 2。[计划布局](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/plan.rs#L61)最多 16 项任务。现有成员「顺序组」控制先后次序，不能表达父子交付关系。

**建议只增加一层可选的模块分组。** 单项任务继续直派，多个独立实现沿用现有并行模式。只有涉及多份交付、共享接口或集成验收时，才在批准页展示模块负责人、交付范围和集成标准。

| 角色 | 可以承担 | 权限边界 |
|---|---|---|
| 主控 | 确认目标、提出分组、协调跨模块问题、汇总结果 | 不因承担总责获得额外写入或审批权 |
| 模块负责人 | 在指定范围提出拆分、核对接口、汇总未决事项 | 不自行启动第二个调度器，不扩大人员、目录或权限 |
| 执行成员 | 在获批任务内实现，必要时承担指定集成工作 | 受现有文件范围、账号并发和写入检查约束 |
| 审查成员 | 核对子任务及组合版本，提交独立结论 | 遵守 P1-1，不能自行签收本人修改 |

**如何接入。** 在现有计划上增加模块标识、负责人、所属任务和集成判据。宿主在批准前把分组展开为同一张无环任务依赖图，统一校验总数、权限和资源后交给 [order::queue](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/order.rs#L56)。分组负责展示、汇总及暂停范围，不单独持有执行权。需要模型协调的步骤也要纳入计划与调用预算。运行中新增任务或扩大范围，回到计划修订与确认流程。

**难点与处理。** 负责人等待下属时不能长期占用模型或文件资源。父级状态按当前子交付版本推导，任一采用的子任务重开即冻结相关父级验收。若只是接口拼接错误，仅修集成步骤。超过 16 项时拆成有明确交接点的多轮计划，不通过嵌套绕过限制。暂停父级时禁止启动其新子任务，恢复父级不会清除子任务自己的暂停。

**通过条件。** 用「生成导出文件」和「生成索引」两个模块做对照。两边各自通过，索引却多引用一个未导出的文件，集成审查必须发现。修复时无关模块不重复执行。若分组没有减少人工协调或提高缺陷检出率，继续使用平级工作流。

## 实施顺序与回退

**优先做一个可复测的小版本。** 在同一套固定模型答复下，验证「重启后旧审查失效」「同 ID 不重复调用」「关闭修订后停止」三件事。它们不依赖新的负责人角色、长期记忆或供应商用量支持。通过后再引入自动判断返工范围。

| 批次 | 可独立交付的改动 | 进入下一批的条件 | 发生问题时 |
|---|---|---|---|
| 第一批 · P0 基础 | 确认参数往返，原轮去重，恢复时保守重验，落实修订开关 | 能重放旧记录、丢响应和晚到回执，未出现错误放行或重复派发 | 不确定的结果转待核，禁用自动续办 |
| 第二批 · P0 局部返工 | 记录实际依赖与版本，分类失败，计算影响范围，补跨重启记录 | 同文件接续修改、跨模块接口和独立任务均验证正确 | 退回到受影响阶段重验，仍遵守修订开关与预算 |
| 第三批 · P1 审查和成本 | 升级审查协议，先测量现有调用，再切换复核策略 | 自审不冒充独立审查，重复心跳不触发调用，未知用量可见 | 保留本机监控和旧协议兼容读取，缺证据的结果不自动通过 |
| 第四批 · P2 交接和分组 | 先试人工确认的交接记录，再在多模块项目试一层分组 | 交接无关键遗漏，组合缺陷能检出，人工协调成本有改善 | 新计划恢复平级分工，保留原交接和历史归属 |

### 兼容性与运行安全

- **旧数据。** [Rust 数据结构](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/types.rs#L258)、[前端类型](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/schema.ts#L130)、[计划字段提取](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/recovery.ts#L13)和房间历史需要同步演进。新字段允许缺省，旧记录显示「版本未知」。旧答复可读，旧授权不生效。前端回传的版本号和摘要只作定位。缺少后端可复核的原证据时，从当前基线重新验证。将变更后的计划作为新版本保留来源，不能覆盖原记录。
- **待处理状态。** [Run::finish](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L321) 会清空工作区并释放锁。需要保留候选、等待补证或裁决时，使用独立的非终态「待处理」，在 [flow_action](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src-tauri/src/collaboration/mod.rs#L800) 和[界面状态表](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/src/agents/projects/schema.ts#L286)同步定义核对、补验、修订和放弃等动作。等待期间释放模型并发名额，展示仍持有的目录锁及原因。在「待处理」期间不派发新工作。用户放弃时按现有预览撤回规则清理，撤回失败要显示受影响文件。
- **并发一致性。** 同一运行按顺序提交候选更新、证据失效和界面状态。模型调用及耗时文件操作不要长时间占用界面状态锁，返回后按预期版本复核。预览和正式写入期间保留目录保护及必要的写入互斥，替换前重新检查外部改动。
- **持久化与隐私。** 前端本地存储保存展示资料，新的后端记录只保存必要的标识、版本、状态及脱敏摘要。增加存储前验证旧数据可读与回退，并覆盖磁盘写满、记录损坏及清理历史。未决记录不可静默清除。不能持久化时，禁用依赖它的自动恢复并说明原因。
- **行为变更。** 将「关闭修订」「主控接管」「只读诊断」「可选未验项」列为用户可见差异。实施时同步检查[根 README 的回退说明](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/README.md#L35)、[项目指南](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/PROJECT_GUIDE.md#L155)和设置页文案，避免同一开关出现两种解释。

## 验收矩阵

以下是建议新增的回归场景。优先用临时目录、固定模型答复、模拟故障和可控时钟。真实桌面通信、业务行为与真实供应商用量分开验证。

| 关联 | 操作或注入的故障 | 可观察的通过条件 |
|---|---|---|
| P0-1 | A 版通过，恢复后生成等长但内容不同的 B 版，再回放 A 的通过记录 | B 版处于待重验，旧记录可查，旧窗口写入次数为 0 |
| P0-1 | 只改验收条件、测试依赖，或在预览后由外部编辑文件 | 相应证据失效。外部改动不被覆盖，未写入时不能显示已写入 |
| P0-2 | 从 WebView 发送固定 ID 和时间，并发及顺序重放，另发同 ID 不同正文 | 原值往返一致，同一要求只处理一次，冲突内容被拒 |
| P0-2 | 已发送后丢响应，等过 120 秒、重开房间、再切换运行 | 不自动重发，不产生第二个后继计划。查询不到原结果时显示待核 |
| P0-3 | 只让倍增出错，另测两个成员接续编辑同一文件 | 加法模块不重做。共享文件按正确版本链重建，补丁不重复叠加 |
| P0-3 | 分别关闭修订、用尽预算、缺少测试器、截断交接 | 不越过设置自动修复。缺工具可补验，截断未被转交主控继续执行 |
| P0-3 | 进入待补证状态后切换房间，再补验或放弃 | 候选仍可查看，其他项目可获得模型名额。放弃后释放目录锁，撤回预览失败时列出冲突文件 |
| P1-1 | 分别模拟作者改名后自审和必测反例无证据 | 显示自检或待补证，独立通过次数为 0 |
| P1-2 | 模拟三次无变化心跳、一次阻塞、一次解除后再阻塞 | 空转调用为 0，两次独立阻塞各最多复核一次，停止后不再派发 |
| P1-3 | 重放重复尾包、只有总量、无用量、取消后仍有用量的响应 | 按调用去重，已知数据保留，合计明确标出覆盖率和缺口 |
| P2-1 | 旧决定被撤销、两项目同名、交接故意缺失一条约束 | 不引用废弃结论，不串项目，缺项有提示，旧授权不恢复 |
| P2-2 | 两个子任务各自通过，集成有错，之后重开一项并暂停父级 | 发现接口偏差，父级旧结论失效，暂停期间无新执行，无关模块保留 |

### 建议复用的测试入口

- [Rust 协作测试](../src-tauri/src/collaboration/tests.rs)覆盖权限、恢复、任务顺序和候选写入。补充阶段失效、回执重放和局部返工。前端分别在[项目界面](../tests/project-ui.mjs)、[恢复流程](../tests/project-recovery.mjs)和[心跳状态](../tests/monitor.test.mjs)验证展示与操作。
- [本地模拟服务](../tests/project-host.mjs)与[桌面流程](../tests/project-desktop.mjs)可验证真实命令参数、调用次数和最终文件。应增加返回延迟、断流、用量尾包和错误交付。模拟服务能验证计数规则，不能证明某个真实供应商提供这些数据。
- 实施后从仓库根目录按[现有构建与复测约定](https://github.com/ayacyann/AgentsChat/blob/f8857de255ccee4f0c449df6d9c7a70c64a900dc/README.md#L126)运行。Windows EXE 沿用 `npm run tauri -- build --no-bundle`，桌面测试通过 `AGENTSCHAT_TEST_EXE` 指向本次构建，避免误用旧程序。

**如何判断改造有收益。** 在相同样例、相同模型与配置下，先比较已知缺陷漏检、错误放行、重复写入和越权次数。指定故障样例中出现错误放行、重复写入或越权时停止扩大试用。通过后再比较无关任务重跑数、无效复核调用数、人工介入次数、端到端耗时和可核算用量。记录样本量、缺失项及失败样本，不用单次结果推算固定节省比例。

## 参考依据

- **AgentsChat** 以上代码链接均指向本仓库。原方案的现状分析以改造前的版本为准，[项目设计与验收指南](../README.md)中的规划项需要与实际实现分开看待。
- **AgentDaemonDoc** 参考《AgentDaemon 总体设计规划》v1.8 的验收基准、返工、投递和交接设计，以及《PoC 验证方案》M06–M08、《验收用例库》T01–T40 与《Memory 实验方案》。其中原生会话控制、自动派单和成本收益尚待验证。
- **实践经验** 参考资料包的 B2 独立评审与最终验收、1A-03-1 用量复盘。前者曾因测试夹具缺少真实旧版数据形态而漏检，后者把主控复验与执行成员的消耗分开统计。本文用这两个案例设计了兼容性反例和用量核对方法。
