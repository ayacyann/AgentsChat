import assert from "node:assert/strict";

export async function saveExcerpts(p, scope, items) {
  await p.evaluate(({ scope, items }) => {
    sessionStorage.setItem("excerpts:" + JSON.stringify(scope), JSON.stringify(
      items.map(item => ({ round: 1, taskId: "", clipped: false, text: "", summary: "",
        chars: (item.text || "").length + (item.summary || "").length, ...item }))));
  }, { scope, items });
}

// Keep the actual dispatch states in storage, including an unfinished
// attempt with an older reply. Only the visible state changes on disconnect.
export function interruptionFixture(view) {
  const { started, cells } = view;
  const name = "合成分组";
  cells.forEach((cell, i) => {
    cell.taskId = "task-" + i;
    cell.started = started;
    cell.state = ["busy", "done", "queued", "busy", "pending"][i];
  });
  cells[0].note = "上次派发的记录";
  cells[0].module = { name, owner: false };
  cells[1].module = { name, owner: true };
  cells[1].output = "已保存的完整结果";
  cells[1].ended = started + 110;
  cells[1].responses = [{ kind: "reply", accepted: true, attempt: 1, time: started + 110, text: cells[1].output }];
  cells[3].integration = { criterion: "结果逐条核实" };
  for (const cell of [cells[2], cells[4]]) cell.attempt = cell.started = 0;
  cells[0].attempt = 2;
  cells[0].responses = [{ kind: "reply", attempt: 1, time: started - 200, text: "保留首次答复" }];
  view.peak = 2;
  view.modules = [{ name, state: "working", completed: 1, taskIds: ["task-0", "task-1"] }];
  view.usage = [cells[0], cells[1], cells[3]].map(({ taskId, model }, i) => ({
    callId: "call-" + i, runId: view.id, result: i === 1 ? "ok" : "pending", sent: true,
    targets: [{ taskId, attempt: 1 }], elapsedMs: 20, member: model,
    purpose: "execute", label: "成员" + model, tokens: i === 1 ? { total: 123 } : null,
  }));
  view.events = [{ time: started + 200, text: "正在派发合成任务" }];
  view.agentContext = { synthetic: [{ role: "assistant", text: "上一轮的成员记忆", time: started }] };
}

async function verifyExcerptControls(p, excerpts, raw, summary) {
  const viewport = p.viewportSize();
  const first = excerpts.first(), last = excerpts.last();
  const copy = item => item.getByRole("button", { name: "复制片段", exact: true });
  const feedback = item => item.locator(".interrupted-copy").getByRole("status");
  const writes = () => p.evaluate(() => window.excerptWrites.map(w => w.text));
  // Control completion order without accessing the system clipboard.
  await p.evaluate(() => {
    const requests = window.excerptWrites = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: text => new Promise((resolve, reject) => requests.push({ text, resolve, reject })),
    } });
  });
  try {
    await p.setViewportSize({ width: 820, height: 720 });
    const opener = first.locator(":scope > summary");
    await opener.evaluate(el => {
      el.scrollIntoView({ block: "end", behavior: "instant" });
      el.focus({ preventScroll: true });
    });
    await opener.press("Enter");
    const region = first.getByRole("region", { name: /任务 #1/ });
    await region.waitFor();
    assert.ok(await opener.evaluate(el => document.activeElement === el));
    assert.ok(await region.evaluate(el => {
      const pane = el.closest(".board").getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      const visible = Math.min(rect.bottom, pane.bottom) - Math.max(rect.top, pane.top);
      return visible >= Math.min(rect.height, 2 * parseFloat(getComputedStyle(el).lineHeight)) - 1
        && el.closest("details").scrollWidth <= el.closest("details").clientWidth + 1;
    }), "Narrow board should reveal the first lines without horizontal scrolling");
    const text = first.locator(".interrupted-text");
    const formatted = "【工作摘要】任务一退出前的正文\n  第二行";
    assert.equal(await text.textContent(), formatted);
    assert.deepEqual(await writes(), []);
    await copy(first).click();
    await p.evaluate(() => window.excerptWrites[0].resolve());
    await feedback(first).filter({ hasText: "已复制" }).waitFor();
    assert.ok(await copy(first).evaluate(el => document.activeElement === el));

    const toggle = first.getByRole("button", { name: "查看原始片段", exact: true });
    for (const action of [toggle, copy(first)])
      assert.equal(await action.getAttribute("aria-describedby"), await region.getAttribute("aria-labelledby"));
    await toggle.click();
    assert.equal(await text.textContent(), raw);
    assert.equal(await feedback(first).textContent(), "");
    await copy(first).click();
    await copy(first).click();
    await p.evaluate(() => window.excerptWrites[2].resolve());
    await feedback(first).filter({ hasText: "已复制" }).waitFor();
    await p.evaluate(() => {
      window.excerptWrites[1].reject(new Error("late failure"));
      return new Promise(requestAnimationFrame);
    });
    assert.equal(await feedback(first).textContent(), "已复制");
    await first.getByRole("button", { name: "查看整理后的片段", exact: true }).click();
    assert.equal(await text.textContent(), formatted);
    await last.locator(":scope > summary").click();
    await last.getByRole("region", { name: /任务 #4/ }).waitFor();
    assert.match(await last.innerText(), /任务四只收到摘要/);
    await copy(last).click();
    await p.evaluate(() => window.excerptWrites[3].reject(new Error("denied")));
    await feedback(last).filter({ hasText: "复制失败" }).waitFor();
    const withSummary = value => `公开摘要\n${summary}\n\n正文\n${value}`;
    assert.deepEqual(await writes(), [withSummary(formatted), withSummary(raw), withSummary(raw), "任务四只收到摘要"]);
  } finally {
    await p.evaluate(() => { delete navigator.clipboard; delete window.excerptWrites; });
    await p.setViewportSize(viewport);
  }
}

export async function verifyInterruptedProject(p) {
  const board = p.locator(".board");
  const tray = p.locator(".project-aside");
  const cards = board.locator(".task-card");
  const draft = "仅保存在本会话\n不投递";
  const input = p.getByLabel("继续与主控对话", { exact: true });
  const savedView = () => p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .find(r => r.id === "queue-room").job.view);
  const before = await savedView();
  await input.fill(draft);
  assert.equal(await cards.count(), 5);
  assert.equal(await tray.locator(".project-seat.active").count(), 2);
  assert.match(await board.locator(".run-metrics").innerText(), /2 项运行中/);
  assert.match(await board.locator(".usage-report > summary").innerText(), /请求中 2/);
  await cards.first().locator(":scope > summary").click();
  await p.evaluate(started => {
    window.queueIPC.frames = [{ slot: 1, revision: 1, mode: "cli", started, checked: Date.now(),
      activity: Date.now(), outputAt: Date.now(), round: 1, chars: 8,
      text: "合成流式预览片段", summary: "", steps: [], clipped: false }];
  }, before.started);
  const preview = cards.first().getByText("合成流式预览片段", { exact: true });
  await preview.first().waitFor();
  assert.match(await cards.first().innerText(), /实时输出/);
  await p.evaluate(() => { window.queueIPC.offline = true; });
  await p.locator('.board[data-phase="interrupted"]').waitFor();
  await preview.first().waitFor();
  assert.match(await cards.first().innerText(), /停止前的输出/);
  assert.equal(await cards.first().locator(".copy-task-result").count(), 0);
  const scope = [before.projectId, before.roomId, before.id];
  const raw = '  {\n    "summary":"任务一退出前的正文\\n  第二行';
  const summary = "任务一公开摘要\n  保持缩进";
  await saveExcerpts(p, scope, [
    { slot: 1, taskId: "task-0", round: 2, text: raw, summary },
    { slot: 3, taskId: "stale-id", text: "错位的旧任务" },
    { slot: 4, taskId: "task-3", summary: "任务四只收到摘要" },
  ]);
  await saveExcerpts(p, [before.projectId, "other", before.id], [{ slot: 1, taskId: "task-0", text: "隔壁会话" }]);
  for (const reload of [false, true]) {
    if (reload) await p.reload({ waitUntil: "domcontentloaded" });
    await p.locator('.board[data-phase="interrupted"]').waitFor();
    assert.equal(await input.inputValue(), draft);
    assert.match(await p.locator('.project-entry.active .room-flow').innerText(), /已中断.*可重跑/);
    assert.equal(await tray.locator(".project-seat.active").count(), 0);
    assert.equal(await tray.locator(".dash-button").evaluate(b => getComputedStyle(b).borderTopStyle), "solid");
    assert.match(await board.locator(".run-metrics").innerText(), /并发峰值 2/);
    assert.match(await board.locator(".run-metrics").innerText(), /1 次请求已结束/);
    assert.match(await board.locator(".run-metrics").innerText(), /已记录 |用时未确认/);
    const usage = board.locator(".usage-report");
    assert.match(await usage.locator(":scope > summary").innerText(), /123 Token.*结果未确认 2/);
    assert.doesNotMatch(await usage.textContent(), /请求中/);
    assert.equal(await usage.locator(".usage-call").filter({ hasText: "结果未确认" }).count(), 2);
    assert.deepEqual(await cards.locator(":scope > summary .state").allTextContents(),
      ["已中断", "已完成", "本次未执行", "已中断", "本次未执行"]);
    assert.match(await cards.first().locator(":scope > summary").innerText(), /用时未确认/);
    assert.doesNotMatch(await cards.nth(1).locator(":scope > summary").innerText(), /用时未确认/);
    assert.equal(await board.locator('[data-state="busy"], .output-hint, .live-warning').count(), 0);
    assert.doesNotMatch(await board.locator(".module-panel").textContent(), /执行中|集成审查中/);
    const chat = board.locator(".live-chat-feed");
    assert.doesNotMatch(await chat.innerText(), /进行中|正在派发|等待执行|正在执行|合成流式预览片段/);
    assert.equal(await chat.getByText("已保存的完整结果", { exact: true }).count(), 1);
    assert.equal(await chat.getByText("保留首次答复", { exact: true }).count(), 1);
    await cards.nth(3).locator(":scope > summary").click();
    assert.equal(await cards.nth(3).locator(".live-empty").count(), 0);
    const after = await savedView();
    for (const key of ["cells", "events", "usage", "modules", "agentContext", "conversation"])
      assert.deepEqual(after[key], before[key], key);
    assert.deepEqual(await p.evaluate(() => window.queueIPC.calls), []);
  }
  const excerpts = board.locator(".run-top .interrupted-excerpt");
  await excerpts.first().waitFor();
  assert.match(await board.locator(".interrupted-heading").innerText(), /已中断，未完成/);
  assert.equal(await excerpts.count(), 2);
  assert.match(await excerpts.first().innerText(), /任务 #1.*第 2 次请求/s);
  assert.equal(await p.locator(".interrupted-scroll").count(), 0);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.outputReads.map(a => a.slot)), [undefined]);
  await verifyExcerptControls(p, excerpts, raw, summary);
  assert.doesNotMatch(await board.innerText(), /错位的旧任务|隔壁会话/);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.outputReads.map(a => a.slot)), [undefined, 1, 4]);
  assert.equal(await input.inputValue(), draft);
  assert.doesNotMatch(JSON.stringify(await savedView()), /任务一退出前的正文|任务一公开摘要|任务四只收到摘要/);
  assert.doesNotMatch(await board.locator(".live-chat-feed").innerText(), /任务一退出前的正文|任务一公开摘要|任务四只收到摘要/);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.calls), []);

  // A later plan interrupted before it had any cells. The previous run's
  // excerpts must stay behind the expansion for that exact historical run.
  await saveExcerpts(p, [before.projectId, before.roomId, "next-plan"], [{ slot: 0, text: "仅有规划片段" }]);
  await p.evaluate(() => {
    const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
    const room = rooms.find(r => r.id === "queue-room");
    room.jobHistory = [room.job];
    room.job = { spec: room.job.spec, view: { ...room.job.view, id: "next-plan", offlineFrom: "planning",
      calls: 0, elapsedMs: 14, cells: [], modules: [], events: [], conversation: [], stage: 0,
      usage: [{ ...room.job.view.usage[0], runId: "next-plan", targets: [], purpose: "plan", elapsedMs: 0, sent: false }] } };
    localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms));
  });
  await p.reload({ waitUntil: "domcontentloaded" });
  await excerpts.first().locator("summary").click();
  assert.match(await excerpts.first().innerText(), /主控规划/);
  assert.match(await board.locator(".run-metrics").innerText(), /请求结果未确认.*用时未确认/s);
  assert.match(await board.locator(".run-metrics").innerText(), /规划未完成/);
  assert.doesNotMatch(await board.locator(".run-metrics").innerText(), /0\.0 秒|0 \/ 0|并发峰值/);
  assert.equal(await board.locator(".run-top .progress-line, .stage-report").count(), 0);
  const usage = board.locator(".usage-report");
  assert.match(await usage.locator(":scope > summary").innerText(), /Token 用量未知.*结果未确认 1/);
  assert.doesNotMatch(await usage.textContent(), /0\/0|0 ms|请求中/);
  assert.match(await usage.textContent(), /可能已消耗额度/);
  assert.equal(await excerpts.first().locator(".interrupted-text").textContent(), "仅有规划片段");
  const past = board.locator(".historical-round");
  await past.locator(":scope > summary").click();
  await past.locator(".interrupted-excerpt > summary").first().click();
  assert.match(await past.locator(".interrupted-text").textContent(), /任务一退出前的正文/);
  assert.doesNotMatch(await past.innerText(), /仅有规划片段/);
  assert.equal(await input.inputValue(), draft);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.calls), []);
}
