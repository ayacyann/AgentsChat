# CrewVela《一人成队》

60 秒，16∶9，60 fps，48 kHz 立体声。整片在同一套暖白灯光下完成。首尾均标明项目已按 MIT 许可开源，画面不含网址。

镜头跟着一个橙色小球认识 CrewVela。它踩亮两颗键帽，两条线绳把同一条问题送到两名成员面前。线绳绕成 @，让固定角色接过工作。消息随纸飞机飞进飞书群。结尾的 4,725 颗小球汇成 CrewVela 字标。

画面、配乐和音效均由代码生成。用户提供的参考图用于核对背景色。渲染时只需代码、系统字体和列出的依赖，不读取参考图、录屏、旧片或音频样本。

## 镜头与产品依据

依据项目提交 `cc84c0f`。商城、对话、改动和测试回执是虚构示例。界面为动效重绘，渲染过程不访问实际账户，不向外发送消息。

| 时间 | 镜头 | 项目依据 |
| --- | --- | --- |
| 00–05 秒 | CrewVela 与开源信息 | `LICENSE`、`src/brand.ts` |
| 05–12 秒 | 键盘上选择两名成员 | `src/roundtableModel.ts` 中的 9 个 Agent 系列 |
| 12–18 秒 | 只读并行问答 | `src/components/RoundtableComposer.tsx` |
| 18–26 秒 | 按顺序修复、验证与查看改动 | `src/components/RoundtableTimeline.tsx` |
| 26–36 秒 | 通过 @ 选择项目简报 Bot | `src-tauri/src/bots/routing.rs`、`src/components/BotsWorkspace.tsx` |
| 36–44 秒 | 已绑定飞书群内的问答 | `docs/user-guide.md` 中的飞书 IM 说明 |
| 44–60 秒 | 角色汇合与字标 | `README.md` 中的品牌文案 |

## 重新渲染

本机使用 Python 3.12、OpenGL 4.3、FFmpeg 和 FFprobe。默认以 NVIDIA NVENC 编码主片，分享版使用 libx264 两遍编码。需要系统已安装 Noto Sans SC、Noto Serif SC、Arial 和 Cascadia Mono。以下命令从项目根目录执行。

```powershell
$film = 'scripts/crewvela-film'
$py = 'output/crewvela-ensemble/.venv/Scripts/python.exe'
rtk proxy uv venv --python 3.12 output/crewvela-ensemble/.venv
rtk proxy uv pip install --python $py -r $film/requirements.txt
rtk proxy $py $film/render.py all
rtk proxy $py $film/verify.py
```

已有虚拟环境可直接执行最后两行。若没有 NVENC，可用 `render.py all --cpu` 切换主片编码器，图形渲染仍需要 OpenGL。该备选编码方式未在此次交付中测试。导出会覆盖 `output/crewvela-ensemble` 下的同名产物。

## 产物

- `CrewVela-Ensemble-4K60.mp4` 为 3840 × 2160 主片。
- `CrewVela-Ensemble-1080p60.mp4` 为 1920 × 1080 分享版。
- `CrewVela-Ensemble-cover.jpg` 为独立渲染的 4K 封面。
- `CrewVela-Ensemble-frames.jpg` 为从分享版解码得到的 18 帧分镜。
- `score.wav` 为独立立体声混音。

## 代码

`film.py` 编排镜头。`stage.py` 和 `rig.py` 管理 GPU、矢量字体、镜头曲线和带厚度的界面。`mascot.py`、`keys.py`、`thread.py` 和 `chorus.py` 处理绒毛、键盘、线绳、纸飞机与粒子群。`desk.py` 和 `crew.py` 绘制工作台与群聊。`score.py` 和 `synth.py` 编曲并合成立体声。

`render.py stills --times 3.7 9.3 16.7 30.5 49.8` 可以按秒独立生成 4K 关键帧。

`verify.py` 核对可选 Agent 名称、界面文案、开源标记和容器元数据。它从导出文件读取 8 个背景色样本，与参考图色值比较，并完整解码两版音视频，检查时长、帧数、黑帧、停帧、削波、声道中断及两版音画一致性。
