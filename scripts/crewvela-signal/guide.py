"""Optional external Chinese narration cues. No player track is enabled by default."""

from cast import check_text
from stage import OUT

CUES = (
    (0.80, 3.60, "多个 Agent，一个工作台。"),
    (4.33, 6.70, "从九种 Agent 里挑选搭档。"),
    (7.26, 9.44, "导出星表，编号统一为三位。"),
    (9.55, 12.48, "两个终端互发消息，定下补零规则。"),
    (12.92, 14.97, "先预览，再交给搭档。"),
    (15.08, 17.13, "把修复进展带回原会话。"),
    (17.53, 19.13, "新对话也记得项目约定。"),
    (19.24, 21.13, "选好简报，接着做。"),
    (21.35, 23.31, "两位成员同时检查。"),
    (23.48, 25.76, "侧聊里追问，结论带回主聊。"),
    (26.04, 29.41, "一位成员修复，另一位接着验证。"),
    (29.57, 31.36, "预览表格，确认编号。"),
    (31.92, 35.39, "给不同的 Agent 分发技能、分配 MCP 服务。"),
    (36.25, 39.60, "在 Bots 群里点名，一个审查，一个写简报。"),
    (40.15, 42.88, "用连接器核对合并和部署状态。"),
    (43.22, 46.15, "确认任务卡，让 Bot 定时巡检。"),
    (46.68, 50.28, "在群里提问，Bot 引用原消息回复。"),
    (51.67, 54.63, "你的 AI 团队，就在桌面上。"),
    (56.52, 59.78, "CrewVela 已按 MIT 许可开源。"),
)


def stamp(seconds):
    minutes, millis = divmod(round(seconds * 1000), 60000)
    whole, ms = divmod(millis, 1000)
    return f"00:{minutes:02d}:{whole:02d},{ms:03d}"


def export():
    lines = []
    last = 0
    for n, (start, end, caption) in enumerate(CUES, 1):
        check_text(caption, public=True)
        if not last <= start < end <= 60 or len(caption) / (end - start) > 9:
            raise ValueError(f"Check subtitle {n}")
        lines.extend([str(n), f"{stamp(start)} --> {stamp(end)}", caption, ""])
        last = end
    name = OUT / "Star-Chart.zh-Hans.srt"
    name.write_text("\n".join(lines) + "\n", encoding="utf-8-sig", newline="\r\n")
    print(f"{len(CUES)} subtitles", name)


if __name__ == "__main__":
    export()
