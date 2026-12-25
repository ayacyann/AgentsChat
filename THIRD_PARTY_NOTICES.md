# 第三方声明

## AgentsChat 0.5.6 桌面入口

本地发布包保留 CrewVela 的许可与上游声明。以下旧版功能说明同时用于标识上游来源，具体启用范围见 [版本声明](NOTICE.md)。本入口使用独立的命令行适配器，未随包分发 Magpie、各厂商 CLI 或 Claude Agent SDK。客户端标识与头像角标使用 [Lobe Icons](THIRD_PARTY_NOTICES/lobe-icons-LICENSE)。

自 0.5.2 起，按需安装功能从发布方或软件包仓库另行下载工具。选中安装后，Node.js、npm、pnpm、uv、Python、所选 CLI 和依赖各自适用其上游许可与服务条款。ZCode 由固定版本源码在本机构建，随安装保存上游 LICENSE、NOTICE.md 和 THIRD-PARTY-NOTICES.md。来源和版本见[安装与维护](AGENT_GUIDE.md)。这些运行时及其账号信息没有打进 AgentsChat 发布包。

Grok Build、DSH 和 Kimi Code 的本机请求检查直接使用 [hyper 1.10.1](THIRD_PARTY_NOTICES/hyper-1.10.1-LICENSE.txt)、[hyper-util 0.1.20](THIRD_PARTY_NOTICES/hyper-util-0.1.20-LICENSE.txt) 和 [http-body-util 0.1.3](THIRD_PARTY_NOTICES/http-body-util-0.1.3-LICENSE.txt)。httpdate 1.0.4 随附 [MIT](THIRD_PARTY_NOTICES/httpdate-1.0.4-LICENSE-MIT.txt) 和 [Apache 2.0](THIRD_PARTY_NOTICES/httpdate-1.0.4-LICENSE-APACHE.txt) 原文。

### 项目协作组件

| 用途 | 组件与随附许可 |
| --- | --- |
| Windows 目录选择 | [rfd 0.16.0 · MIT](THIRD_PARTY_NOTICES/rfd-0.16.0-LICENSE.txt) |
| PPTX 容器 | [zip 2.4.2 · MIT](THIRD_PARTY_NOTICES/zip-2.4.2-LICENSE.txt) |
| 测试副本与候选文件 | tempfile 3.27.0，[MIT](THIRD_PARTY_NOTICES/tempfile-3.27.0-LICENSE-MIT.txt) 或 [Apache 2.0](THIRD_PARTY_NOTICES/tempfile-3.27.0-LICENSE-APACHE.txt) |
| 目录锁标识 | sha2 0.10.9，[MIT](THIRD_PARTY_NOTICES/sha2-0.10.9-LICENSE-MIT.txt) 或 [Apache 2.0](THIRD_PARTY_NOTICES/sha2-0.10.9-LICENSE-APACHE.txt) |

Python、Node.js、npm 和 Cargo 测试器由本机提供。验证脚本使用的 python-pptx 不随桌面程序分发。

## 代码文件图标

语言和开发格式图标来自 [Devicon v2.18.0](https://github.com/devicons/devicon/tree/v2.18.0) 及 Python、TypeScript 的官方品牌素材。来源、商标说明和 MIT 许可原文见 [devicon-LICENSE.txt](THIRD_PARTY_NOTICES/devicon-LICENSE.txt)。

## Phosphor Icons

界面中的通用图标及 `src/assets/neutral-agents/*.svg` 来自 [Phosphor Icons](https://github.com/phosphor-icons/react)，当前锁定版本为 `@phosphor-icons/react` 2.1.10。中性会话图标通过 `node scripts/generate-neutral-agent-icons.mjs` 生成；图标轮廓来自该库，颜色与运行时的对应关系由 CrewVela 设置，不是厂商品牌标识。

Copyright (c) 2020 Phosphor Icons

采用 MIT 许可证，完整原文见 [phosphor-icons-LICENSE](THIRD_PARTY_NOTICES/phosphor-icons-LICENSE)。

## Claude Agent SDK

聊天功能的 Claude 辅助进程使用 Anthropic 发布的 `@anthropic-ai/claude-agent-sdk`。© Anthropic PBC. All rights reserved. 适用条款见 [Claude Code 法律与合规说明](https://code.claude.com/docs/en/legal-and-compliance)。

## Calamine

Excel 预览使用 [Calamine](https://github.com/tafia/calamine)。

```text
The MIT License (MIT)

Copyright (c) 2016 Johann Tuffe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## 其他随附许可

- 大型源文件编辑使用 [CodeMirror 6](https://codemirror.net/)。编辑器及其依赖的版本、版权和 MIT 许可原文见 [codemirror-LICENSES.txt](THIRD_PARTY_NOTICES/codemirror-LICENSES.txt)。

- 本地语音识别使用 [transcribe.cpp 0.4.1](https://github.com/handy-computer/transcribe.cpp/releases/tag/v0.4.1) 和 [CPAL](https://github.com/RustAudio/cpal)。原生运行库与其随附的许可文件来自上游发布包。按需下载的 [SenseVoiceSmall GGUF 模型](https://huggingface.co/handy-computer/SenseVoiceSmall-gguf) 适用模型卡列出的条款。

- Markdown 显示使用 [react-markdown](https://github.com/remarkjs/react-markdown) 与 [remark-gfm](https://github.com/remarkjs/remark-gfm)，及其解析依赖；原始许可与声明见 [markdown-LICENSES.txt](THIRD_PARTY_NOTICES/markdown-LICENSES.txt)。

- 模型头像的独立 SVG 角标（含 Z.ai、OpenAI、DeepSeek、MiniMax 等 16 个家族）来自 [Lobe Icons](https://github.com/lobehub/lobe-icons)，Copyright (c) 2023 LobeHub，MIT 许可原文见 [lobe-icons-LICENSE](THIRD_PARTY_NOTICES/lobe-icons-LICENSE)。人物原画与画内发卡的来源另见[头像与标识说明](ASSET_LICENSES.md)。

- 配额适配器：[来源说明](THIRD_PARTY_NOTICES/provider-quota.md)及 [CC Switch 许可证](THIRD_PARTY_NOTICES/cc-switch-LICENSE)。
- portable-pty：[随源码保留的许可证](src-tauri/vendor/portable-pty/LICENSE.md)。

依赖各自附带的许可证继续适用。上述文件也通过 Tauri 资源配置随新构建的安装包分发；直接分发未捆绑 EXE 时，应同时提供这些许可文件。
