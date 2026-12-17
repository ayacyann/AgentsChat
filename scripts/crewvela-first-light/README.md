# CrewVela《破晓》 · First Light

天亮前，能上线吗？

一张航海图进入夜间模式，航线消失在海面里。两位 Agent 分头找原因，接着修改线色、复核结果。发布群里的两个 Bot 先后完成检查和发布说明。镜头从屏幕回到海上，一条橙色的帆船身后出现一支船队。

全片 60 秒，16∶9，中文，无旁白。海面、天空、帆船、毛绒角色、字形、界面、音乐和拟音由本机程序生成。使用系统字体，无外部影像、录音、生成式媒体服务或录屏。画面中的航海图是剧情项目，代码、消息、人员分工、耗时和完成状态均为示例。片中的界面为演示重绘，做了放大和取舍。实际使用需要对应 CLI、账号、权限及飞书群绑定。制作时没有发起真实发布或向飞书发送消息。

## 内容依据

按 CrewVela 主分支 `356dcc3`、Windows 0.1.22 Beta 制作。

| 时间 | 镜头 | 项目依据 |
| --- | --- | --- |
| 00–08 秒 | 光标、橙帆和本地多 Agent 工作台 | `src/brand.ts`、`README.md` |
| 08–12 秒 | 从九个 Agent 系列里选出 Claude Code 和 Codex | `src/roundtableModel.ts` |
| 12–22 秒 | 并行问答只读分析，转为按顺序回复，修改、复核、查看本轮改动 | `src/components/RoundtableComposer.tsx`、`src/components/RoundtableTimeline.tsx` |
| 22–28.5 秒 | 夜间航线亮起，回到海面，两个常用角色加入发布群 | `src/components/BotsWorkspace.tsx` |
| 28.5–36.5 秒 | 六项工具，前置任务完成后由人派发下一项 | `src/components/BotWorkspaceTools.tsx`、`src/components/BotGroupTasks.tsx` |
| 36.5–44 秒 | 群消息执行明细、耗时、产物和本地 Bot 日报 | `src/components/BotGroupTasks.tsx`、`src/botReports.ts` |
| 44–48 秒 | 在已绑定的飞书群内点名提问 | `docs/user-guide.md` |
| 48–60 秒 | 船队、品牌、GitHub 仓库名和 MIT 开源信息 | `README.md`、`LICENSE` |

## 成片

| 文件 | 内容 |
| --- | --- |
| `CrewVela-First-Light-4K60.mp4` | 3840 × 2160，60 fps，3,600 帧 |
| `CrewVela-First-Light-1080p60.mp4` | 1920 × 1080，60 fps，3,600 帧 |
| `CrewVela-First-Light-1080p30.mp4` | 1920 × 1080，30 fps，1,800 帧，取自主片的偶数帧 |
| `CrewVela-First-Light-cover.jpg` | 独立构图的 4K 横版封面 |
| `CrewVela-First-Light-frames.jpg` | 18 个实片镜头，标记分、秒和帧号 |
| `First-Light.wav` | 48 kHz 浮点立体声，含配乐和拟音 |

视频采用 H.264、BT.709 和 AAC 立体声。分享版由 4K 主画面缩放，轻量版从同一条 4K 画面每两帧取一帧再缩放。

## 复现

在仓库根目录执行以下 PowerShell 命令。独立源码包中包含本片目录和同级 `crewvela-signal` 所需的公共模块，保持目录关系即可渲染。核对产品原文的 `verify.py` 需要完整仓库。

需要 Python 3.12、OpenGL 4.3、支持 H.264 NVENC、libx264 和 AAC 的 FFmpeg，以及 FFprobe。字体使用 Noto Sans SC、Noto Serif SC、Segoe UI、Arial、Cascadia Mono。本次在 Windows 和 RTX 5060 Ti 上渲染。请为中间文件及输出留出约 3 GB 空间。

```powershell
$film = 'scripts/crewvela-first-light'
$env:CREWVELA_FILM_OUTPUT = Join-Path $env:USERPROFILE 'Videos\CrewVela-Render'
$py = Join-Path $env:CREWVELA_FILM_OUTPUT '.venv\Scripts\python.exe'
rtk proxy uv venv --python 3.12 (Join-Path $env:CREWVELA_FILM_OUTPUT '.venv')
rtk proxy uv pip install --python $py -r scripts/crewvela-signal/requirements.txt
rtk proxy $py $film/render.py all
rtk proxy $py $film/verify.py
```

未设置 `CREWVELA_FILM_OUTPUT` 时写入 `output/crewvela-first-light`。同名渲染结果会更新。未安装 RTK 时可省略 `rtk proxy`，在 PowerShell 中运行变量指向的程序时用 `& $py`。

- `first_light.py` 按秒编排镜头。`sea.py`、`sail.py` 和 `water.glsl` 处理镜头、波谱、反射、船体网格、帆布与水花。
- `typecase.py` 从字形距离场构建三维数字和 @。`chart.py`、`bots.py`、`current.py` 和 `titles.py` 处理地图、演示动画、光丝和品牌镜头。
- `soundtrack.py` 在 120 BPM 下编排 30 小节，生成弦乐、铜管、拨弦、打击乐、海浪和界面反馈。共用相邻目录中的 `synth.py`、`orchestra.py`、`stage.py`、`glass.py`、`mascot.py` 和 `cast.py`。
- `render.py` 支持 `draft`、`test`、`picture`、`score`、`mux`、`compact`、`cover` 和 `all`。其中 `mux` 和 `compact` 都依赖画面和音轨。使用 `stills.py 1920 5.6 15.6 20.3 35.7 53.9` 查看关键帧。
- `verify.py` 检查九个 Agent、六项工具、执行条件和开源标记，核对视频时间戳、分辨率、色彩和声道，完整解码三版，检测黑帧、停帧和音频中断，比对音轨与画面并生成分镜图。
