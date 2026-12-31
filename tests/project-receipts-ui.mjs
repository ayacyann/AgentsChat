import assert from "node:assert/strict";

// Runs inside the isolated project-queue-ui fixture. All messages are synthetic.
async function loadReceipts(page, multiple) {
  await page.evaluate(multiple => {
    const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
    const room = rooms.find(r => r.id === JSON.parse(localStorage.getItem("agentschat.active-room.1")));
    const view = room.job.view;
    const time = new Date(2026, 11, 30, 1, 37, 46).getTime();
    const receipt = { id: "reply", runId: view.id, time, status: "applied", guidance: "adopted" };
    view.appendMessages = [receipt, { ...receipt, runId: "another-run", id: "old" }];
    if (multiple) {
      view.appendMessages.push(
        { ...receipt, id: "extra", time: time + 1000, incremental: true },
        { ...receipt, id: "long", time: time + 2000, execution: "blocked", notice: "合成执行提示".repeat(15) },
      );
      view.conversation.push({ role: "user", messageId: "extra", time: time + 1000, text: "合成增量要求" });
    }
    localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms));
  }, multiple);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".conversation-receipt").first().waitFor();
}

export async function verifyReceipts(page) {
  await loadReceipts(page, false);
  const row = page.locator(".conversation-next-round");
  const receipts = row.locator(".conversation-receipt");
  assert.equal(await receipts.innerText(), "主控已回复 · 已交给后续任务");
  assert.equal(await receipts.getAttribute("title"), "01:37:46");
  for (const width of [1800, 1360, 1040, 880]) {
    await page.setViewportSize({ width, height: 680 });
    await page.evaluate(() => document.fonts.ready);
    const [select, hint, receipt] = await Promise.all([
      row.locator(".delivery-select"), row.locator("> span"), receipts,
    ].map(el => el.boundingBox()));
    const center = box => box.y + box.height / 2;
    assert.ok(Math.abs(center(select) - center(receipt)) < 1);
    if (width >= 1360) {
      assert.ok(Math.abs(center(hint) - center(receipt)) < 1);
      assert.ok(select.x + select.width <= hint.x && hint.x + hint.width <= receipt.x);
    } else {
      assert.ok(hint.y >= receipt.y + receipt.height - 1);
    }
    assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await page.locator(".continuation-info").evaluate(el => el.scrollHeight <= el.clientHeight + 1));
    await page.getByLabel("继续与主控对话", { exact: true }).click({ trial: true });
  }
  await loadReceipts(page, true);
  assert.equal(await receipts.count(), 3);
  assert.match(await receipts.nth(1).innerText(), /01:37:47/);
  assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await row.getByRole("button", { name: "带入增量计划" }).click();
  assert.match(await page.getByLabel("继续与主控对话", { exact: true }).inputValue(), /合成增量要求/);
  assert.deepEqual(await page.evaluate(() => window.queueIPC.calls), []);
}
