import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
const page=await browser.newPage({viewport:{width:1200,height:800}});
await page.goto(new URL("/tests/fixtures/terminal-handoff.html",process.env.CREWVELA_UI_URL||"http://localhost:1420").href);
const button=name=>page.getByRole("button",{name,exact:true});
await button("工作交接").click();
await page.getByLabel("交代给接手者（可选）").fill("审查最近修改");
await button("预览交接内容").click();
await page.getByText("工作目录：G:\\tmp", {exact:false}).waitFor();
await button("确认交接").click();
await page.getByRole("alert").waitFor();
await button("撤销并恢复来源").click();
await page.getByText("已撤销",{exact:true}).waitFor();
await button("预览交接内容").click(); await button("确认交接").click();
await page.getByText("已提交到接手终端",{exact:true}).waitFor();
await button("关闭").click();await button("工作交接").click();
await button("预览新增进展并接回原会话").click();
assert.match(await page.locator(".terminal-handoff pre").first().innerText(),/新增进展/);
await button("确认交接").click(); await button("关闭").click();
await page.getByText("CLI fixture",{exact:true}).waitFor();
// A dispatch receipt already in flight must not win against a later restore.
await page.reload();
await page.evaluate(() => {
  const api = window.__TAURI_INTERNALS__, invoke = api.invoke.bind(api);
  const transfer = { id:"pending", sourceId:"source", targetId:"target", phase:"dispatching",
    sourceTitle:"CLI fixture", targetRuntime:"codex", cwd:"G:\\tmp", context:"handoff", parent:null, legacy:false };
  window.dispatchReads = 0;
  api.invoke = async (command, args) => {
    if (command === "terminal_handoff_list") {
      if (++window.dispatchReads === 2) return new Promise(resolve => {
        window.lateReceipt = () => resolve([{ ...transfer, phase:"submitted" }]);
      });
      return [{ ...transfer }];
    }
    if (command === "terminal_handoff_action" && args.action === "restore") {
      transfer.phase = "cancelled";
      return { ...transfer };
    }
    return invoke(command, args);
  };
});
await button("工作交接").click();
await page.waitForFunction(() => !!window.lateReceipt);
await button("撤销并恢复来源").click();
await page.getByText("已撤销", { exact:true }).waitFor();
await page.evaluate(() => {
  window.lateReceipt();
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});
assert.equal(await page.getByText("已撤销", { exact:true }).count(), 1, "a late dispatch receipt cannot undo recovery");
console.log("PASS terminal title bar → preview → failed launch → recovery → handoff → return");
} finally {await browser.close();}
