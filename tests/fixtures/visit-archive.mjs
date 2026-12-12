import assert from "node:assert/strict";

// Traverse the real scroller so every deferred batch has been on screen.
export async function visitLongArchive(page) {
  await page.locator(".archived-settings-summary").getByText("100 个会话").waitFor();
  await page.waitForFunction(() => {
    const spacer = document.querySelector(".archived-settings-panel [data-deferred-spacer]");
    if (!spacer) return true;
    spacer.scrollIntoView({ block: "start" });
    return false;
  });
  const labels = await page.locator(".archived-settings-title-line strong").allTextContents();
  assert.equal(new Set(labels).size, 100);
  assert.ok(labels.some(title => title.startsWith("归档会话 100 ·")));
}
