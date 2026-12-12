import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const url = new URL("/tests/fixtures/git-async-ui.html", process.env.CREWVELA_UI_URL || "http://127.0.0.1:1432");
  const release = (command, error, cwd) => page.evaluate(args => window.gitMock.release(...args), [command, error, cwd]);
  await page.goto(url.href);
  const workspace = page.getByRole("combobox", { name: "选择 Git 工作区" });
  assert.equal(await workspace.locator("option").count(), 2, "POSIX case-sensitive paths remain distinct");
  const unstage = page.getByTitle("取消暂存", { exact: true });
  await unstage.waitFor();
  assert.deepEqual(await page.evaluate(() => window.gitMock.calls.filter(call => call.command === "git_status").map(call => call.args.cwd)), ["/Repo"]);
  assert.equal(await page.evaluate(() => window.gitMock.calls.some(call => call.command === "git_diff")), false);
  await page.locator(".git-source-sidebar-file-main").first().click();
  await page.getByRole("document", { name: "Git Diff" }).getByText("diff /Repo /Repo.txt").waitFor();
  await page.getByRole("button", { name: "返回变更列表" }).click();
  assert.equal(await page.evaluate(() => window.gitMock.calls.filter(call => call.command === "git_diff").length), 1);
  await page.getByPlaceholder("提交信息", { exact: true }).fill("Repo A draft");
  await unstage.evaluate(button => { button.click(); button.click(); });
  assert.equal(await page.evaluate(() => window.gitMock.calls.filter(item => item.command === "git_unstage").length), 1);
  await workspace.selectOption("project:b");
  await page.getByText("/repo.txt", { exact: true }).first().waitFor();
  await release("git_branches", undefined, "/repo");
  await release("git_branches", undefined, "/Repo");
  await release("git_unstage");
  assert.equal(await page.getByText("old-receipt.txt", { exact: true }).count(), 0);
  await page.locator(".git-source-sidebar-overflow summary").click();
  await page.getByRole("button", { name: "Merge…", exact: true }).first().click();
  assert.equal(await page.locator(".git-source-sidebar-overflow[open]").count(), 0, "Choosing an action dismisses the menu");
  assert.equal(await page.getByRole("dialog").locator("select").inputValue(), "/repo-branch");
  await page.getByRole("button", { name: "关闭合并分支" }).click();
  const draft = page.getByPlaceholder("提交信息", { exact: true });
  const trigger = page.locator(".git-source-sidebar-primary summary");
  await trigger.click();
  await page.locator(".git-source-sidebar-primary details[open]").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".git-source-sidebar details[open]").count(), 0);
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  const immediatelyDismissed = await trigger.evaluate(node => {
    node.click();
    const wasOpen = node.parentElement.open;
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return wasOpen && !node.parentElement.open && document.activeElement === node;
  });
  assert.ok(immediatelyDismissed, "Escape must work before the browser dispatches the first toggle event");
  await trigger.click();
  await draft.click();
  assert.equal(await page.locator(".git-source-sidebar details[open]").count(), 0, "Pointer outside dismisses the menu");
  await draft.fill("first commit");
  const commit = page.locator(".git-source-sidebar-primary > button");
  await commit.evaluate(button => { button.click(); button.click(); });
  await draft.fill("next draft");
  await release("git_commit");
  assert.equal(await draft.inputValue(), "next draft");
  assert.equal(await page.evaluate(() => window.gitMock.calls.filter(item => item.command === "git_commit").length), 1);
  await page.getByRole("button", { name: "AI 生成提交信息", exact: true }).click();
  await draft.fill("manual revision");
  await release("git_generate_commit_message");
  assert.equal(await draft.inputValue(), "manual revision");
  await commit.click();
  await release("git_commit", "commit failed");
  await page.getByText(/commit failed/).waitFor();
  assert.equal(await draft.inputValue(), "manual revision");
  await commit.click();
  await release("git_commit");
  await page.waitForFunction(() => document.querySelector("textarea").value === "");
  await draft.fill("Repo B draft");
  await workspace.selectOption("project:a");
  assert.equal(await draft.inputValue(), "Repo A draft");
  await workspace.selectOption("project:b");
  assert.equal(await draft.inputValue(), "Repo B draft");
  mkdirSync("output/playwright", { recursive: true });
  await page.screenshot({ path: "output/playwright/git-source-async.png", fullPage: true });

  await page.goto(new URL("?mode=initial-failure", url).href);
  const refresh = page.getByRole("button", { name: "刷新 Git 状态", exact: true });
  const failure = page.locator(".git-source-sidebar-banner.error");
  await failure.filter({ hasText: "unavailable" }).waitFor();
  assert.equal(await refresh.isEnabled(), true, "a missing Git snapshot must not prevent retry");
  await draft.fill("recover the draft");
  await refresh.click();
  await page.waitForFunction(() => window.gitMock.pending.some(item => item.command === "git_status"));
  assert.equal(await refresh.isDisabled(), true);
  assert.equal(await commit.isDisabled(), true);
  await failure.filter({ hasText: "git_status unavailable" }).waitFor();
  assert.doesNotMatch(await failure.innerText(), /git_settings_get|git_branches/);
  await page.locator(".git-source-sidebar-overflow summary").click();
  const actions = page.locator(".git-source-sidebar-overflow[open]");
  for (const name of ["Fetch", "Pull", "Merge…"]) {
    assert.equal(await actions.getByRole("button", { name, exact: true }).isDisabled(), true);
  }
  await page.keyboard.press("Escape");
  await release("git_status");
  await unstage.waitFor();
  assert.equal(await failure.count(), 0, "successful retry dismisses stale read errors");
  assert.equal(await commit.isEnabled(), true);
  assert.equal(await draft.inputValue(), "recover the draft");
  for (const command of ["git_settings_get", "git_branches", "git_status"]) {
    assert.equal(await page.evaluate(command => window.gitMock.calls.filter(item => item.command === command).length, command), 2);
  }

  await page.goto(new URL("?mode=settings", url).href);
  const save = page.getByRole("button", { name: "保存设置", exact: true });
  assert.equal(await save.isDisabled(), true);
  await release("git_settings_get", "settings read failed");
  assert.equal(await save.isDisabled(), true);
  await page.getByRole("button", { name: "重新读取" }).click();
  await release("git_settings_get");
  const prefix = page.getByPlaceholder("crewvela/");
  await prefix.fill("custom/");
  await save.evaluate(button => { button.click(); button.click(); });
  assert.equal(await prefix.isDisabled(), true);
  assert.equal(await page.evaluate(() => window.gitMock.calls.filter(item => item.command === "git_settings_save").length), 1);
  await release("git_settings_save", "settings save failed");
  await page.getByText(/settings save failed/).waitFor();
  assert.equal(await prefix.inputValue(), "custom/");
  await save.click();
  await release("git_settings_save");
  await page.getByText("Git 设置已保存", { exact: true }).waitFor();
  mkdirSync("output/playwright", { recursive: true });
  await page.screenshot({ path: "output/playwright/git-async.png", fullPage: true });
  // The alternative component also uses the shared status and diff logic.
  // All actions here are local mock IPC. No repository or remote is touched.
  await page.goto(new URL("?mode=workbench", url).href);
  const board = page.locator(".git-workbench");
  await board.locator(".git-file-main").first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.gitMock.calls.filter(c => c.command === "git_status")
    .map(c => c.args.cwd).sort()), ["/Repo", "/repo"], "each project is read once on first load");
  assert.equal(await page.evaluate(() => window.gitMock.calls.some(c => c.command === "git_branches")), false,
    "the workbench has no merge selector and should not request branches");
  const titleButton = title => board.getByTitle(title, { exact: true });
  const button = name => board.getByRole("button", { name, exact: true });
  const complete = async (control, command) => {
    await control.click();
    await page.waitForFunction(name => window.gitMock.pending.some(call => call.command === name), command);
    assert.equal(await page.evaluate(() => window.gitMock.pending.length), 1);
    if (command !== "git_settings_save") {
      assert.equal(await page.evaluate(() => window.gitMock.pending[0].args.cwd), "/repo");
    }
    await release(command);
  };
  await board.locator(".git-workspace-list button").filter({ hasText: "Repo B" }).click();
  await button("刷新 Git 状态").click();
  await board.locator(".git-file-main").filter({ hasText: "changes.ts" }).click();
  await board.getByText("diff /repo changes.ts", { exact: true }).waitFor();
  await board.locator(".git-file-main").filter({ hasText: "committed.ts" }).click();
  await board.getByText("diff /repo committed.ts", { exact: true }).waitFor();
  await complete(button("保存设置"), "git_settings_save");
  for (const [title, command] of [["取消暂存","git_unstage"],["暂存","git_stage"],["全部取消暂存","git_unstage"],["全部暂存","git_stage"]]) {
    await complete(titleButton(title), command);
  }
  for (const title of ["丢弃", "全部丢弃", "Force Push with lease"]) {
    page.once("dialog", dialog => dialog.dismiss());
    await titleButton(title).click();
  }
  assert.equal(await page.evaluate(() => window.gitMock.calls.some(c => c.command === "git_discard" || c.command === "git_remote")), false);
  for (const title of ["Fetch", "Pull --ff-only", "Push"]) await complete(titleButton(title), "git_remote");
  assert.deepEqual(await page.evaluate(() => window.gitMock.calls.filter(c => c.command === "git_remote").map(c => c.args.action)), ["fetch", "pull", "push"]);
  for (const label of ["提交", "提交并推送"]) {
    await complete(button("AI 生成"), "git_generate_commit_message");
    await complete(button(label), "git_commit");
  }
  assert.deepEqual(await page.evaluate(() => window.gitMock.calls.filter(c => c.command === "git_commit").map(c => c.args.pushAfter)), [false, true]);
  assert.deepEqual(errors, []);
  console.log("Git UI: workspace isolation, branch ordering, duplicate actions, draft preservation, failure/retry and settings passed");
} finally { await browser.close(); }
