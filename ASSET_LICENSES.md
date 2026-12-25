# 头像与标识来源

## 0.5.1 应用图标

2026 年 12 月 24 日使用 OpenAI ImageGen 依据用户提供的角色四视图绘制。保留浅绿色长发、双侧白花和浅紫飘带，表情与向右歪头的姿势参考用户提供的 Claude、Gemini 头像。应用图标独立于模型头像与厂商标识。用户的四视图未作为发布文件分发。

[透明 PNG 原图](src-tauri/agentschat-icons/character-source.png) · [Windows 多尺寸 ICO](src-tauri/agentschat-icons/icon.ico)

- PNG SHA-256 `281118D48E1D5FCA2395E1C992D6854BC95DEFDAC581D2F5927B0C3620938C31`
- ICO SHA-256 `E16722973B1A68ADA0D83AA8B7D1A9FE76FC74A3E9C184620CC08FD782879DE7`

## 客户端和模型

0.5.3 使用 [Lobe Icons 的 WorkBuddy 标识](https://lobehub.com/zh/icons/workbuddy)作为客户端列表、标题和客户端配色选项的图标，资源为 `@lobehub/icons-static-svg/icons/workbuddy-color.svg`。WorkBuddy 默认模型使用 `hunyuan.png` 和混元角标，已识别的具体型号使用各自的头像，手动设置优先。未知型号、加载中和加载失败时使用应用的 `128x128.png` 作为占位。标识和头像仅用于区分来源，不会改变实际调用的模型。

0.4 版在执行通道列表增加 21 个客户端标识。映射位于 `src/agents/clientIcons.ts`，所用 SVG 与模型角标来自同一套 [Lobe Icons](https://github.com/lobehub/lobe-icons)，见 [MIT 许可原文](THIRD_PARTY_NOTICES/lobe-icons-LICENSE)。客户端图标标识执行工具，模型头像标识推理目标，两者在混合通道中可能不同。图标和产品名称的商标权归相应权利人所有。

Claude 和 Gemini 沿用用户上传的两张参考图。其余 14 张以用户提供的画风与姿势为参考，用 OpenAI ImageGen 生成或修订。GPT 参考 Gemini 和 Claude 的探身姿势，保留白发、双角和白金裙装。DeepSeek 和 GLM 依据用户反馈重新绘制了发型或头肩结构。人物发卡绘在图中，独立导出时也会保留。项目未将网上查到的他人绘画文件打包。

## 造型与出处

发型、服饰与配饰查阅了 [梗鲸社区图鉴](https://aigengtu.com/characters)、[AI 拟人创作来源梳理](https://www.uied.cn/posts/922989) 和 [AI Model Musume](https://github.com/larcgpt/ai-model-musume)。上善无形、ZipZipPipe 等作者的社区作品是部分造型的参考。这里记录的是本项目选用的造型，角色配色和装饰经过重新设计，不代表官方统一设定或厂商背书。

| 模型 | 发型与服饰 | 画内发卡 | 圆形头像角标 |
|---|---|---|---|
| DeepSeek | 海蓝渐变长发、白发带与海军蓝围裙，头顶无鳍 | 喷水小鲸鱼 | DeepSeek |
| GPT | 白发龙角、细辫和白金圆领礼裙 | 交织结与薄荷水滴 | OpenAI |
| Claude | 橙色长发、黑白礼装 | 橙花和飘带 | Claude |
| Gemini | 蓝紫猫耳、星饰衣领 | 彩色四芒星 | Gemini |
| 千问 | 青花小帽、蓝紫侧辫和盘扣披肩 | 祥云结与流苏 | Qwen |
| GLM | 黑色长发、狐耳、墨绿挑染与黑白裙装 | 玉色边框的 Z 和小吊坠 | [Z.ai](https://z.ai/) |
| Kimi | 银紫侧马尾与不对称星夜裙 | 月牙与蓝星 | Kimi |
| MiniMax | 杏橙短发、粉色贝雷帽与记者装 | 声波海螺 | MiniMax |
| Grok | 金色双马尾、蝠翼发绳与黑色礼裙 | 带斜线的黑行星 | Grok |
| 豆包 | 栗棕波波头与白紫拉链外套 | 笑脸包子 | Doubao |
| 文心 | 雾蓝低发髻、针织背心与领带 | 书本与爪印 | Wenxin |
| Mistral | 金色螺旋卷、宽檐帽和红色披风 | 落日像素 M | Mistral |
| 混元 | 中式双髻、红围巾与企鹅胸针 | 金元宝配红流苏 | Hunyuan |
| Llama | 奶油卷发与绒毛连帽衫 | 戴围巾的小羊驼 | Meta |
| Gemma | 银蓝编发与棱镜披领 | 冰蓝晶星 | Gemma |
| Perplexity | 墨绿侧辫、斗篷和提灯领扣 | 几何罗盘 | Perplexity |

## 授权与分发

用户提供的参考图、衍生形象和商标不自动适用项目源码 MIT 许可。公开再分发或商用前应确认原画、角色和商标使用授权。独立角标来自 [Lobe Icons](https://github.com/lobehub/lobe-icons) 的 @lobehub/icons-static-svg 1.107.0，Copyright (c) 2023 LobeHub。MIT 许可见 THIRD_PARTY_NOTICES/lobe-icons-LICENSE。商标归各自权利人所有。

## 原图 SHA256

- claude.jpg 20DDCC25A8E277D07F1622CA74A8235AC40EBB334E54739DEBB94096D7A40790
- deepseek.png D9081CE69471AC6ABACEB59654E1958645B5CAAFCD8A19EF1B5A2D03B1F42F70
- doubao.png 72F6D4CC37566133049C342A246EA41F77B078DFF7DB2C64EA48600CF9F1919F
- ernie.png 306AECA40C7428DF79FD3813634B737DDB1C9CE789335E051E5E4CA510A7FF35
- gemini.jpg BA5165C2C9B1196336B8BC59C4EDFCD1D37734E0BB7D82C9D9C95BEBCC1A4CFA
- gemma.png 740E310FDD36C91DCA31F25378E07E5CA1D390A6B2E115D68E31B442F28DCE2E
- glm.png 34490816F3BBCFDC114AFA4716A7433EE485AFA279D890C2546670B8E4808129
- gpt.png 54BF1BCE6FBF9F8781C96156FC8167E1C0655CF08941A32EF0A41D1EF0C65424
- grok.png F238B44714968B1E5D5E86E48BB369A942FB0F86FDE43BB6B432A92BFC6E0C70
- hunyuan.png 9986AF5D8C1AC2DB8777B834921C7C66B4EDFF5155270061B4C89C63127103B0
- kimi.png DF22DE488CAB0B6CA9F2D3E88331942FCB2FA4187AD323D3DA9CA96A0B2CF704
- llama.png ACFFB433AB6D39BE919A59990E1020FF5055D6668032CC965C369D6809BB1E0B
- minimax.png 86C4EE07A0298F358301E14EF0FC0CED799E0D6E3F867972153278AD49123EF4
- mistral.png 059968544D0B73BB5FF8C668D1ADB7FF84344642D39746EE9664C0AAE4CAAC88
- perplexity.png 3589BB6B2C253C9131BEDD46E93DD89E6503CC1720675EB0701C936888FB670B
- qwen.png 7BE421A219D6654BF3E1956961C9ED63B961C349393988776DB936F4134480DF
