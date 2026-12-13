"""The same nine seat numbers follow the agents from the orrery to the recap."""

import re
from functools import lru_cache

NAMES = (
    "Kimi Code",
    "OpenCode",
    "Pi",
    "Claude Code",
    "Codex",
    "Google Antigravity",
    "ZCode CLI",
    "DeepSeek Harness",
    "MiniMax Code",
)
BOTH = ("Claude Code", "Codex")
STAR_NAMES = ("天狼星", "织女星", "金星")
ROLES = {"Claude Code": "审查助手", "Codex": "开发助手"}
SERVICE_NAMES = ("代码仓库", "Vercel 部署", "LibTV 画布", "Context7 文档")
SERVICE_TYPES = ("代码仓库", "预览部署", "创作画布", "开发文档")


def seat(agent):
    return f"{NAMES.index(agent) + 1:02d}"


def display(g, agent):
    return ROLES[agent] if g.public else agent


def roster_label(g, agent):
    if not g.public:
        return agent
    return ROLES.get(agent, "")


def channel(g):
    return "在项目群里" if g.public else "在飞书群里"


# A public edition may only identify the project itself. The other cut uses
# plain service names, never service-specific graphics, monograms or fonts.
THIRD_PARTY = re.compile(
    r"Claude|Codex|Kimi|OpenCode|\bPi\b|Google|Antigravity|ZCode|DeepSeek|MiniMax|"
    r"Vercel|LibTV|Context7|飞书|\bGit\b|\bnpm\b|GitHub",
    re.IGNORECASE,
)
UNEXPECTED = re.compile(r"[^\x20-\x7E\u4E00-\u9FFF·。，、？！：→]")
OLD_CASE = re.compile(
    r"乱码|全乱了|UTF-?8|BOM|EF BB BF|文件头|编码故障|星名终于能读了", re.IGNORECASE
)


@lru_cache(maxsize=8192)
def check_text(text, public=False):
    """Block unplanned character sets, old demo copy and leaked names before rasterization."""
    if UNEXPECTED.search(text) or OLD_CASE.search(text):
        raise ValueError(f"Unexpected display string {text!r}")
    if public and THIRD_PARTY.search(text):
        raise ValueError(f"External name in public cut: {text!r}")
