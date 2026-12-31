import assert from "node:assert/strict";

export async function verifyMarkdownReplies(page) {
  const source = [
    "软甲\n软乙", "硬甲  \n硬乙", "硬丙\\\n硬丁", "段甲\n\n段乙",
    "- 列甲\n- 列乙", "```txt\n码甲\n码乙\n```",
  ].join("\n\n");
  await page.evaluate(text => {
    const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
    const room = rooms.find(r => r.id === "solo");
    room.rows.push({ kind: "user", text: "问甲\n问乙" }, { kind: "reply", model: room.mode, text });
    localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms));
  }, source);
  await page.reload({ waitUntil: "domcontentloaded" });
  const reply = page.locator(".agent-reply-details").last();
  const paragraphs = reply.locator(":scope > p");
  assert.equal(await paragraphs.first().textContent(), "软甲\n软乙");
  assert.deepEqual(await paragraphs.allInnerTexts(), ["软甲 软乙", "硬甲\n硬乙", "硬丙\n硬丁", "段甲", "段乙"]);
  assert.deepEqual(await reply.locator("li").allInnerTexts(), ["列甲", "列乙"]);
  assert.equal((await reply.locator("pre code").innerText()).trimEnd(), "码甲\n码乙");
  assert.equal(await page.locator(".mine p").last().innerText(), "问甲\n问乙");

  // Capture the actual button payloads without touching the system clipboard.
  await page.evaluate(() => {
    window.copiedReplies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async text => window.copiedReplies.push(text) } });
  });
  try {
    await reply.locator("button.copy").click();
    await reply.locator(".markdown-code-head button").click();
    assert.deepEqual(await page.evaluate(() => window.copiedReplies), [source, "码甲\n码乙"]);
  } finally {
    await page.evaluate(() => { delete navigator.clipboard; delete window.copiedReplies; });
  }
}
