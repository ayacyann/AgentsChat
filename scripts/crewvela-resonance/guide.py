"""Check every advertised feature against the checkout, then generate the optional guide."""

import re
from itertools import pairwise

from symbols import NAMES, TOOLS
from timing import BEAT, END, OUT, ROOT

BASELINE = "8991dd8d8af501fc57cab9fb8ad3a9fc53f3aed0"
# One short line per cue for the external, optional accessibility track.
CUES = (
    (0, "按一下空格，鼓机怎么响了两声？"),
    (6, "叫上桌面里的 Agent，一起修。"),
    (12, "CrewVela 接入九个 Agent 系列。"),
    (20, "一个工作区，四个独立终端。"),
    (25, "Claude Code 把问题发给 Codex。"),
    (30, "查到了。键盘和点击都触发了播放。"),
    (35, "预览工作目录、历史和改动，再确认交接。"),
    (40.5, "Codex 接手后，还能把进展带回来。"),
    (44, "再查一遍。两位成员只读并行，各自判断。"),
    (48, "轻按解决了，长按还会连响。"),
    (52, "选中一句追问，答案带回主聊。"),
    (56, "新对话也能找回项目约定。"),
    (61, "这次按顺序，先修复，再复核。"),
    (66, "查看本轮改动。六项测试全通过。"),
    (69.5, "在右侧打开文件、Git、终端和浏览器。"),
    (73, "把常用技能分发给多位成员。"),
    (77, "也能为成员分配 MCP 服务。"),
    (81, "把常用角色设成 Bot，按职责分派，或直接点名。"),
    (88, "第一项完成后，派发下一项。"),
    (93, "打开明细，查看耗时和交付文件。"),
    (96, "连接器可以查文档和部署状态。"),
    (99.5, "安排工作日巡检，核对后确认。"),
    (104, "绑定飞书、Telegram 或 Discord。"),
    (108, "电脑端保持运行，手机上也能提问。"),
    (112, "再按一下。只响一声。"),
    (116, "这次，合拍了。"),
    (120, "CrewVela。多个 Agent，一个工作台。MIT 开源。"),
)
# The paths are project source, never an assertion that a live account was contacted.
COVERAGE = (
    (
        0,
        "一按两响",
        "片中示例的空格键和浏览器默认点击重复触发。",
        "scripts/crewvela-resonance/drum-checks/browser.mjs",
        "after handover",
    ),
    (
        6,
        "CrewVela",
        "把常用的 Agent 放在同一个本地工作台。",
        "src/brand.ts",
        "本地 Agent 工作台",
    ),
    (
        12,
        "Agent 选择",
        "聊天和 Bots 支持 9 个系列，独立终端支持其中 8 个。DeepSeek Harness 在聊天和 Bots 中使用。",
        "src/roundtableModel.ts",
        "ROUNDTABLE_LABELS",
    ),
    (
        20,
        "多工作区与终端",
        "在工作区页签之间切换，项目会话可分屏排列，也可保存终端布局。",
        "src/components/MultiTerminal.tsx",
        "gridCols",
    ),
    (
        25,
        "独立会话通信",
        "已加载通信工具的受支持会话能互发消息，向审查方提问，再把意见发回来。",
        "src/components/TerminalCommunicationMotion.tsx",
        "TRAVEL_MS",
    ),
    (
        35,
        "工作交接",
        "预览目录、历史和改动。确认后由另一个 Agent 接手，也能预览新增进展并接回原会话。",
        "src/components/TerminalHandoffDialog.tsx",
        "预览新增进展并接回原会话",
    ),
    (
        44,
        "多 Agent 聊天",
        "可切换主 Agent，配置模型和权限，带入附件、语音转写。选择支持并行的成员独立做只读检查。",
        "src/components/RoundtableComposer.tsx",
        "并行问答",
    ),
    (
        52,
        "侧聊和分支",
        "选中一段追问，答复可带回主聊草稿。也能从回复分支到新聊天。",
        "src/components/RoundtableTimeline.tsx",
        "带回主聊",
    ),
    (
        56,
        "项目记忆与简报",
        "启用后，相关约定可在同一项目的新聊天中自动召回。可以查看来源，选择简报条目带入草稿。",
        "src/components/ProjectHandoffPanel.tsx",
        "带入草稿",
    ),
    (
        61,
        "按顺序回复",
        "让一位成员先改，另一位接着复核。",
        "src/components/RoundtableComposer.tsx",
        "按顺序回复",
    ),
    (
        66,
        "本轮改动",
        "从回复打开本轮差异、命令和测试回执。测试数字取自随附鼓机示例。",
        "src/components/RoundtableTimeline.tsx",
        "查看本轮改动",
    ),
    (
        69.5,
        "工作树与侧栏",
        "检查分支和工作树。用 Ctrl+K 定位文件与行号，在右侧浏览文件、Git 改动、终端与本地页面。",
        "src/components/WorkspaceToolPanel.tsx",
        "workspaceTools",
    ),
    (
        73,
        "Skills",
        "从聊天整理草稿，在中央库选择全局或项目范围，批量分发到 Agent。",
        "src/components/SkillCenterPanel.tsx",
        "skill_center_deploy_batch",
    ),
    (
        77,
        "MCP",
        "给受支持的成员分配服务。测试连接和运行时加载状态分别查看。",
        "src/components/RoundtableMcpPanel.tsx",
        "Agent 加载状态",
    ),
    (
        81,
        "Bots",
        "固定工作目录、运行 Agent 和职责。支持私聊和群聊，群内可点名，或由符合条件的负责人按职责分派。",
        "src/components/BotConfiguration.tsx",
        "按职责自动分派",
    ),
    (
        88,
        "共享任务",
        "设置负责人和前置任务，前置完成后由用户派发。工具箱同时展示跨会话搜索、任务模板、Bot 日报和漏跑核对入口。",
        "src/components/BotGroupTasks.tsx",
        "派发给负责人",
    ),
    (
        93,
        "执行明细",
        "核对耗时、成员状态和产物。失败项符合条件时可重试或改派。",
        "src/components/BotGroupTasks.tsx",
        "改派并重试",
    ),
    (
        96,
        "连接器",
        "展示 Context7、Vercel、飞书三例。当前代码有 13 种 CLI 连接器，另有内置 GitHub 集成。实际使用需相应安装和授权。",
        "src/components/BotCliConnectors.tsx",
        "BOT_CONNECTOR_NAMES",
    ),
    (
        99.5,
        "自动化与巡检",
        "工作台支持按时间或会话事件触发。片中示例为确认一项 Bot 定时巡检，检查已绑定仓库的 PR 和 CI。",
        "src/components/AutomationPanel.tsx",
        "会话完成时",
    ),
    (
        104,
        "即时通信",
        "飞书群演示了绑定后的问答。当前本地分支另含 Telegram 私聊和群聊、Discord 私聊和服务器频道，均需相应绑定。保持桌面端运行。",
        "src/components/SettingsDialog.tsx",
        "TelegramImSettings",
    ),
    (
        112,
        "再按一次",
        "鼓机示例处理默认点击和长按重复事件。乐队回到单次触发。",
        "scripts/crewvela-resonance/drum-checks/src/keys.ts",
        "event.repeat",
    ),
    (
        120,
        "开源项目",
        "可在 GitHub 访问 token-hunter/CrewVela。",
        "LICENSE",
        "MIT License",
    ),
)


def stamp(t):
    ms = round(1000 * t)
    secs, part = divmod(ms, 1000)
    return f"00:{secs // 60:02d}:{secs % 60:02d},{part:03d}"


def subtitles():
    rows = []
    for j, ((start, text), (end, _)) in enumerate(pairwise((*CUES, (END, ""))), 1):
        assert 0 <= start < end <= 128
        rows.append(
            f"{j}\n{stamp(start * BEAT)} --> {stamp(end * BEAT - 0.051)}\n{text}\n"
        )
    extra = OUT / "extras"
    extra.mkdir(exist_ok=True)
    (extra / "合拍-可选中文解说.srt").write_text("\n".join(rows), "utf8")


def read(path):
    return (ROOT / path).read_text(encoding="utf8")


def assert_source():
    names = (
        read("src/roundtableModel.ts")
        .split("export const ROUNDTABLE_LABELS:", 1)[1]
        .split("};", 1)[0]
    )
    assert set(re.findall(r': "(.+?)"', names)) == set(NAMES) and len(NAMES) == 9
    cli = (
        read("src/runtimeTaxonomy.ts")
        .split("export const TERMINAL_RUNTIMES:", 1)[1]
        .split("];", 1)[0]
    )
    assert (
        len(set(re.findall('"([a-z_]+)"', cli))) == 8 and "deepseek_harness" not in cli
    )
    conn = (
        read("src/components/BotCliConnectors.tsx")
        .split("export const BOT_CONNECTOR_NAMES:", 1)[1]
        .split("};", 1)[0]
    )
    assert len(re.findall(r'\w+: "(.+?)"', conn)) == 13
    for file, words in {
        "BotWorkspaceTools": TOOLS,
        "WorkspaceToolPanel": ("改动", "文件", "浏览器", "终端", "Git"),
        "SettingsDialog": (
            "FeishuImSettings",
            "TelegramImSettings",
            "DiscordImSettings",
        ),
        "RoundtableTimeline": ("分支到新聊天", "自动召回", "接力上下文"),
        "ProjectMemoryDialog": ("启用记忆", "查看来源"),
        "BotRoutines": ("GitHub", "PR 和 CI"),
        "TerminalPane": ("工作交接",),
        "RoundtableComposer": ("语音输入", "不能修改工作区文件"),
        "BotGroupTasks": ("等待前置", "负责人", "执行明细", "耗时", "产物"),
    }.items():
        code = read("src/components/" + file + ".tsx")
        for word in words:
            if word not in code:
                raise ValueError(f"{word} missing from {file}")


def make():
    assert_source()
    rows = [
        "# CrewVela《合拍》",
        "",
        "按一下空格，为什么会响两声？跟着这个问题，从四个终端走到一次发布。",
        "",
        f"取材于本机提交 `{BASELINE[:7]}`。Telegram 和 Discord 取自这个提交，具体发布版本以所用安装包为准。",
        "",
        "界面和操作均为动画重绘。演示使用虚构项目、对话、任务耗时和发布数据，未登录真实服务。键盘事件和 6 项测试来自随附示例。",
        "",
        "| 时间 | 画面 | 功能与使用条件 | 实现位置 |",
        "| --- | --- | --- | --- |",
    ]
    for b, title, text, path, needle in COVERAGE:
        lines = read(path).splitlines()
        num = next((i for i, line in enumerate(lines, 1) if needle in line), 0)
        if not num:
            raise ValueError((path, needle))
        rows.append(f"| {b * BEAT:05.2f} 秒 | {title} | {text} | `{path}:{num}` |")
    rows += ["", "[访问 CrewVela 仓库](https://github.com/token-hunter/CrewVela)", ""]
    (OUT / "合拍-功能时间表.md").write_text("\n".join(rows), "utf8")
    subtitles()
    print(
        "Product checks passed.",
        len(COVERAGE),
        "chapters,",
        len(CUES),
        "optional subtitles.",
    )


if __name__ == "__main__":
    make()
