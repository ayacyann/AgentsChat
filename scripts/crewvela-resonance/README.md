# CrewVela《合拍》 · In Sync

一个空格键，怎么会敲两次鼓？这一分钟跟着故障走，从四个独立终端到群里的一条回复。

## 作品

128 BPM，4/4 拍，32 小节，60 秒。片中没有旁白。角色、鼓机、灯墙、按键、工作台和手机都是代码绘制的。图形用 Python、OpenGL、GLSL 和 Skia 生成，配乐与拟音由振荡器、滤波噪声、包络和合成混响生成。程序渲染时不读取外部图片、视频、参考片、音频采样或网络服务。字体由本机提供。

成片取材于 CrewVela 本机提交 `8991dd8`。项目介绍中的账号、角色、消息、仓库、工作目录、画面里的耗时和交付记录用于剧情演示。界面按视频的阅读距离重绘，实际界面布局会有差异。未连接生产账号、操作线上仓库或向群聊发消息。Telegram 和 Discord 来自该分支，其他发行版本可能尚未包含。

| 输出 | 规格 |
| --- | --- |
| `CrewVela-InSync-4K60.mp4` | 3840 × 2160，60 fps，3,600 帧 |
| `CrewVela-InSync-1080p60.mp4` | 1920 × 1080，60 fps，3,600 帧 |
| `CrewVela-InSync-1080p30.mp4` | 1920 × 1080，30 fps，1,800 帧 |
| `CrewVela-InSync-web.mp4` | 网页版，1920 × 1080，30 fps，1,800 帧，小于 10 MB |
| `CrewVela-InSync-poster-studio.jpg` 与 `CrewVela-InSync-poster-concert.jpg` | 独立渲染的横版 4K 封面 |
| `CrewVela-InSync-frames.jpg` | 24 个成片镜头，附分、秒、帧号 |
| `CrewVela-InSync-music.wav` | 48 kHz 双声道纯音乐版，保留剧情中演奏的三次底鼓，去除界面拟音 |
| `extras/合拍-可选中文解说.srt` | 手动加载的 27 条文字解说，成片已有画内字幕 |
| `合拍-功能时间表.md` | 22 处片中内容及对应的源码行号 |

四版视频均为 BT.709、H.264、AAC。两版常规 1080p 从 4K 主片生成，保留同一条音轨。单独编码的网页版也取自 4K 主片，使用 192 kbps AAC 重新压制原始混音。两种 30 fps 输出每两帧取一帧。测试脚本检查画面内容、时间戳和音画同步，并逐样本对比三版常规成片的解码音轨。

## 在 Windows 上重绘

保留源码包中 `scripts/crewvela-resonance` 的目录结构，在其上两级目录运行。需要 Python 3.12、OpenGL 4.3、带 h264_nvenc、libx264 和 AAC 的 FFmpeg、FFprobe。主片在 RTX 5060 Ti 上测试。字体包括 Noto Sans SC、Segoe UI、Arial、Bahnschrift 和 Cascadia Mono。不同字体和驱动版本会影响边缘和材质。并行编码也可能使输出文件的字节数略有差别。使用 Windows PowerShell 时可执行以下命令。

```powershell
$film = 'scripts/crewvela-resonance'
$env:RESONANCE_OUT = Join-Path (Get-Location) 'output/crewvela-resonance'
$py = Join-Path $env:RESONANCE_OUT '.venv/Scripts/python.exe'
rtk proxy uv venv --python 3.12 "$env:RESONANCE_OUT/.venv"
rtk proxy uv pip install --python $py -r "$film/requirements.txt"
rtk proxy $py "$film/render.py" all
rtk proxy $py "$film/continuity.py"
rtk proxy $py "$film/readability.py"
rtk proxy $py "$film/verify.py"
rtk proxy $py "$film/web.py"
```

文件写入 `$env:RESONANCE_OUT/CrewVela-InSync`，临时画面、混音和检查记录放在旁边的 `render` 目录。同名成片会更新。若不设置 `RESONANCE_OUT`，输出根目录默认为 `output/crewvela-resonance`。没有 RTK 时可去掉 `rtk proxy`，用 `& $py` 运行 Python 脚本。

- 初次运行先执行 `render.py music`，画面电平依赖混音。它也会独立输出去除拟音的音乐版。
- `render.py proof` 渲染 720p60 校样。可用 `--lo 8 --hi 12` 选秒。仅渲染指定片段时会写入临时目录。
- `render.py master` 渲染主片，`render.py share` 从主片生成两版 1080p。`render.py poster` 生成两张封面。
- `render.py still --times 1.54 4.7 13.65 23.37 37.33 55.1 --width 3840` 独立渲染指定关键帧。
- `web.py` 使用两遍编码生成网页文件，并核对解码画面、时长和混音。如果 FFmpeg 包含 libvmaf，加 `--vmaf` 可再逐帧对比网页版和等尺寸的主片。
- `guide.py` 在含产品源码的 CrewVela 仓库根目录运行。它核对 Agent、终端、连接器、成员权限、工具和 IM 入口，生成带文件位置的功能表与可选 SRT。
- `continuity.py` 在每次换镜、遮罩出入场、角色落地和几次界面衔接的前后各渲染一次，检查 58 个时间点的画面连续性。
- `readability.py` 通过每秒 30 个画面时间点计算主要文案的显示区间、投影高度和安全边距。
- `verify.py` 要求主片、分享版、轻量版、两张封面和原声均已生成。它检查文件格式、完整解码、时间戳、低活动片段、亮度、音轨相关性、响度和真峰值，再生成分镜图。

## 鼓机示例和播放器测试

使用项目的 Node.js 24、Playwright 和本机 Edge。源码包未分发浏览器或 npm 依赖。以下命令在项目根目录执行。

```powershell
rtk proxy node --test "$film/drum-checks/keys.test.mjs"
rtk proxy node "$film/drum-checks/browser.mjs"
rtk proxy node "$film/playback.mjs" --seek-only
rtk proxy node "$film/playback.mjs" --software
rtk proxy node "$film/playback.mjs" --software web
```

`drum-checks/browser.mjs` 在离线页面中聚焦一个真正的按钮，比较三种实现。初始版本同时处理空格键和默认点击。第一处修改阻止默认点击，第二处忽略键盘重复事件。分别运行一次轻按、三次连续按下后松开和一次鼠标点击，预期触发次数依次为 2/4/1、1/3/1、1/1/1。画面的 6 项测试来自 `drum-checks/keys.test.mjs`。

`playback.mjs` 以静音无头模式逐个跳转 16 个位置并从头播放到结束。默认检查三版常规成片。可传入 `4K60`、`1080p60`、`1080p30` 或 `web` 单独检查。播放器的显示丢帧受刷新率和负载影响。

## 修改方向

- `timing.py` 维护节拍、动作时点和镜头表，`film.py`、`transitions.frag` 负责转场。四颗键翻成四个终端的连续动作由 `casting.py` 和 `terminal.py` 共同完成。
- `instruments.py`、`beat.py`、`foley.py` 负责乐器、编曲和拟音。`meter.py` 对最终混音进行 36 个频段的分析，每秒更新 120 次。
- `model.py`、`bench.py`、`studio.frag` 负责三维网格、摄影机、接触阴影、环境光和景深。`players.py`、`groovebox.py`、`rack.py` 和 `festival.py` 负责角色、舞台、模块和纸带。
- `printroom.py`、`letters.py`、`symbols.py` 与 `widgets.py` 绘制字形和控件。`dialogue.py`、`dispatch.py` 编排多 Agent 聊天、验证、群任务和远程问答。
