# CrewVela《星图接力》第二版

片长 60 秒，16∶9，主片 60 fps，48 kHz 立体声。画面、环境、角色、文字、配乐和拟音由 Python 与 GLSL 生成。制作使用系统字体，不读取录屏、图片、视频、声音样本、生成模型或远端服务。

星表里的编号只有一位，团队要按项目约定把它补足三位。两个终端交换线索，成员交接工作，下一轮通过项目记忆和简报继续。出场的星表、文件、消息、差异、测试、部署及任务状态都是剧情数据。界面按投影可读性重绘，原生应用中的布局和动画会有差异。实际使用需要相应的 CLI、账号、授权和运行条件。

公开版用编号、角色和服务类别区分成员及工具。功能版以普通文字标出 Agent、连接器和群聊平台名称。两版都只保留 CrewVela 自身的品牌形象，共用音乐、封面和外置字幕。

## 文件

| 文件 | 用途 |
| --- | --- |
| `CrewVela-Relay-v2-Public-4K60.mp4` | 公开版，3840 × 2160，H.264 / AAC |
| `CrewVela-Relay-v2-Public-1080p60.mp4` | 公开版，1920 × 1080，H.264 / AAC，适合直接分享 |
| `CrewVela-Relay-v2-Public-frames.jpg` | 公开版 20 帧分镜 |
| `CrewVela-Relay-v2-4K60.mp4` | 3840 × 2160，H.264 / AAC，功能版主片 |
| `CrewVela-Relay-v2-1080p60.mp4` | 1920 × 1080，H.264 / AAC，功能版，适合分享 |
| `CrewVela-Relay-v2-1080p30.mp4` | 1920 × 1080，H.264 / AAC，功能版，适合低带宽播放 |
| `CrewVela-Relay-v2-cover.jpg` | 独立渲染的 4K 横版封面 |
| `CrewVela-Relay-v2-frames.jpg` | 功能版 20 帧分镜 |
| `score.wav` | 48 kHz 双声道浮点混音，含原声与拟音 |
| `Star-Chart.zh-Hans.srt` | 可选的 19 条中文解说字幕，独立文件，画面中未叠加 |

## 重新渲染

目录置于 CrewVela 项目的 `scripts/crewvela-signal`，在项目根目录执行。需要 Python 3.12、OpenGL 4.3、FFmpeg（libx264 / AAC）和 FFprobe。本机使用 Noto Sans SC、Noto Serif SC、Arial 和 Cascadia Mono。以下为 Windows PowerShell 示例，rtk 是本项目的命令前缀。

```powershell
$film = 'scripts/crewvela-signal'
$py = 'output/crewvela-signal-clean/.venv/Scripts/python.exe'
rtk proxy uv venv --python 3.12 output/crewvela-signal-clean/.venv
rtk proxy uv pip install --python $py -r $film/requirements.txt
rtk proxy $py $film/render.py all
rtk proxy $py $film/verify.py --redraw
```

输出位于 `output/crewvela-signal-clean`。已有渲染环境可以直接执行最后两行。`all` 会更新同名文件。图形渲染由 GPU 完成，编码使用 CPU。运动镜头每帧采样 8 次，其他镜头采样 3 次，先在浮点缓冲区累加再编码。轻量版以 30 fps 的快门区间独立采样，在 2560 × 1440 渲染后缩至 1080p。不同驱动与字体版本可能影响边缘抗锯齿和排版。

| render.py 参数 | 工作内容 |
| --- | --- |
| `draft` | 1280 × 720、30 fps 的无声预览 |
| `picture` | 4K 画面，生成 `master-video.mp4` |
| `score` | 合成配乐、拟音和混响 |
| `mux` | 使用画面与混音输出功能版的两种 60 fps 规格 |
| `public` | 重新渲染公开版，并使用已生成的混音输出 4K60 和 1080p60 |
| `compact` | 使用同一条混音重新渲染并编码轻量版 |
| `cover` | 独立生成封面 |
| `guide` | 导出用于解释操作的外置中文字幕 |
| `stills --times 1.92 11.79 30.68 38.96 58.81` | 按秒输出 PNG 关键帧 |

## 功能与镜头

取材于制作时的本机工作区（HEAD `6ff7ed0`）与公开版 `cc84c0f`。表中以整秒标注主镜头，连续转场有重叠。

| 时间 | 主要画面 | 依据 |
| --- | --- | --- |
| 00–04 秒 | 轨道站、行星日出和品牌 | `src/brand.ts` |
| 04–07 秒 | 9 种 Agent 中选出两位 | `src/roundtableModel.ts` |
| 07–12 秒 | 多工作区、独立终端分屏、Claude Code 和 Codex 双向通信 | `src/workspaceTabs.ts`、`src/components/MultiTerminal.tsx`、`src-tauri/src/session_mcp.rs` |
| 12–17 秒 | 预览历史、工作目录和变更，确认交接并把新增进展接回原会话 | `src/components/TerminalHandoffDialog.tsx` |
| 17–21 秒 | 记忆已启用、召回项目约定、追溯来源和简报带入草稿 | `src/components/ProjectMemoryDialog.tsx`、`src/components/ProjectHandoffPanel.tsx` |
| 21–26 秒 | 只读并行问答、分支入口、侧聊追问和带回主聊 | `src/components/RoundtableComposer.tsx`、`src/components/RoundtableTimeline.tsx` |
| 26–31 秒 | 按顺序修复、查看本轮改动、测试回执、CSV 文件预览 | `src/components/RoundtableTimeline.tsx`、`docs/user-guide.md` |
| 31–35 秒 | 向两位成员部署 Skills、分配 MCP 服务 | `src/components/SkillCenterPanel.tsx`、`src/components/RoundtableMcpPanel.tsx` |
| 35–40 秒 | Bots 群聊、点名与分工 | `src/components/BotsWorkspace.tsx`、`src-tauri/src/bots/routing.rs` |
| 40–46 秒 | 连接器、代码仓库 PR 与 CI 巡检、任务卡确认 | `src/components/BotConversationCards.tsx`、`src/components/BotRoutines.tsx`、`src-tauri/src/bots/connectors/drivers.rs` |
| 46–51 秒 | 在已绑定的飞书群中提问、引用原消息回复 | `docs/user-guide.md` 的飞书 IM 说明 |
| 51–60 秒 | 操作回顾、三栏工作台、MIT 开源信息 | `src/App.tsx`、`README.md`、`LICENSE` |

两版中的 CSV 都以中文展示星名，修复前后编号从 1、2、3 变为 001、002、003。星图是艺术化转场，天体分布不按实际坐标绘制。分支动作仅展示入口，侧聊演示到带回草稿。飞书引用回复按已取得卡片权限的情形演示。巡检时间指示例任务的触发时间。

## 代码结构与核验

- `film.py` 编排镜头，`render.py` 负责采样、编码与封面。
- `cast.py` 维护席位编号、角色称谓和两版文案，并拦截异常字符、旧示例文字和公开版中的第三方名称。文字绘制前还会检查字体是否包含相应字形。
- `stage.py`、`glass.py`、`light.py` 处理文字、投影、景深、金属与玻璃材质、光轨及合成。
- `orbit.py`、`station.py`、`nebula.py` 创建行星、空间站及星系。角色由 `mascot.py` 与 `crew.py` 绘制。
- `arrival.py`、`relay.py`、`archive.py`、`roundtable.py`、`catalogue.py`、`instruments.py`、`gallery.py` 绘制主要场景。
- `score.py` 编曲，`orchestra.py`、`synth.py` 合成立体声乐器、环境声、点击、移动和撞击音效。
- `verify.py` 对照项目中的 Agent、操作与开源标记，检查显示文案和媒体元数据，完整解码五份音视频，核对时间戳、帧数、亮度变化、声道、响度、峰值及版本间同步。加上 `--redraw` 会重绘两版各 20 个时间点，对照实际解码画面，核对送往字体绘制的文字，并将九个席位的图层逐像素比对为纯数字。验证过程不启动生产账号或执行片中操作。
- `playback.mjs` 借助本项目安装的 Playwright 在无头 Edge 中打开本地 MP4。运行 `rtk proxy node $film/playback.mjs --software Public-1080p60 1080p60 1080p30 Public-4K60 4K60` 可依次检查 8 个跳转点、静音实时播放和浏览器丢帧计数。`--seek-only` 只验证跳转，`--software` 使用软件解码作对照。播放器统计会受刷新频率和机器负载影响。
