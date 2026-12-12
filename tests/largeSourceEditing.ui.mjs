import assert from "node:assert/strict";
import { chromium } from "playwright";

// The test fixture backs native file reads, saves and conflicts with an in-memory map.
const base = process.env.CREWVELA_UI_URL || "http://127.0.0.1:1460";
const url = new URL("/tests/fixtures/file-explorer-editing-ui.html", base).href;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const mode of ["windows", "unix", "mixed", "unavailable"]) {
    const page = await browser.newPage({ viewport: { width: 1180, height: 780 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    let loads = 0;
    await page.route(/\/(?:src\/components\/LargeSourceEditor\.tsx|assets\/LargeSourceEditor-[^/?]+\.js)(?:\?.*)?$/, route => {
      ++loads;
      return mode === "unavailable" ? route.abort() : route.continue();
    });
    await page.goto(url);
    const file = name => page.locator('.file-tree-row[title="' + name + '"]');
    const edit = page.getByRole("button", { name: "编辑文件" });
    const editor = page.getByRole("textbox", { name: "编辑 a.txt" });
    const save = page.getByRole("button", { name: "保存", exact: true });
    await file("b.txt").click();
    await edit.click();
    await page.locator("textarea.file-preview-editor").waitFor();
    assert.equal(loads, 0, "Small files use the built-in editor without loading CodeMirror");
    await page.getByRole("button", { name: "取消" }).click();
    const eol = mode === "windows" ? "\r\n" : "\n";
    const source = Array.from({ length: 8000 }, (_, i) => "第 " + i + " 行\t保留尾部空格 😀  ").join(eol)
      + (mode === "mixed" ? "\r\n" : eol) + eol;
    await page.evaluate(text => window.fileExplorerMock.files.set("A/a.txt", text), source);
    const disk = () => page.evaluate(() => window.fileExplorerMock.files.get("A/a.txt"));
    await file("a.txt").click();
    await page.locator('[data-source-line="3"]').waitFor();
    await edit.click();
    await editor.waitFor();
    if (mode === "mixed" || mode === "unavailable") {
      assert.equal(await editor.evaluate(node => node.tagName), "TEXTAREA");
      assert.equal(await editor.inputValue() === source.replaceAll("\r\n", "\n"), true);
      assert.equal(loads > 0, mode === "unavailable");
      if (mode === "unavailable") {
        await page.getByRole("status").filter({ hasText: "已切换到标准文本框" }).waitFor();
        await editor.press("Control+End");
        await editor.press("Z");
        await save.click();
        await page.locator(".file-preview-code").waitFor();
        assert.ok(await disk() === source + "Z");
      }
    } else {
      assert.ok(loads > 0);
      assert.equal(await editor.getAttribute("aria-multiline"), "true");
      await editor.press("Control+End");
      await editor.press("Enter");
      await page.keyboard.insertText("中文输入\n末行\t  ");
      const updated = source + eol + "中文输入" + eol + "末行\t  ";
      await page.waitForFunction(() => !document.querySelector(".file-preview-edit-bar button").disabled);
      await page.evaluate(() => {
        const pane = document.querySelector(".file-preview-pane");
        window.staleDraft = false;
        window.previewObserver = new MutationObserver(() => {
          if (pane.querySelector("strong")?.textContent === "b.txt" &&
            (pane.querySelector(".file-preview-editor") || pane.textContent.includes("保留尾部空格"))) {
            window.staleDraft = true;
          }
        });
        window.previewObserver.observe(pane, { subtree: true, childList: true, characterData: true });
      });
      await file("b.txt").click();
      await page.getByText("B original", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => {
        window.previewObserver.disconnect();
        return window.staleDraft;
      }), false, "Do not mount an editor or previous source under a different filename");
      await file("a.txt").click();
      await editor.waitFor();
      await editor.press("Control+s");
      await page.locator(".file-preview-code").waitFor();
      const saved = await disk();
      if (saved !== updated) {
        let i = 0;
        while (saved[i] === updated[i]) ++i;
        assert.fail(`Mismatch at ${i}, lengths ${saved.length}/${updated.length}, ${JSON.stringify([saved.slice(i-30,i+62), updated.slice(i-30,i+62)])}`);
      }

      await edit.click();
      await editor.press("Control+Home");
      await editor.press("Q");
      await page.evaluate(() => window.fileExplorerMock.files.set("A/a.txt", "external"));
      await save.click();
      await page.locator(".file-preview-edit-error").waitFor();
      assert.equal(await disk(), "external");
      assert.ok(await page.evaluate(() => {
        const writes = window.fileExplorerMock.calls.filter(row => row.command === "workspace_write_text");
        const first = writes.at(-2).args, conflict = writes.at(-1).args;
        return conflict.expectedContents === first.contents && conflict.contents === "Q" + first.contents;
      }), "Conflict retry keeps the submitted baseline and complete draft");
      await editor.press("Control+z");
      assert.equal(await save.isDisabled(), true);
      await page.getByRole("button", { name: "取消" }).click();
      await page.locator(".file-preview-code").getByText("external", { exact: true }).waitFor();
    }
    assert.deepEqual(errors, []);
    console.log("PASS", mode);
    await page.close();
  }
} finally {
  await browser.close();
}
