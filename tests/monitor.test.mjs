import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaults,
  loadMonitor,
  monitorKey,
  validMonitor,
  projectPreview,
  progressText,
  pulse,
} from "../src/agents/monitorState.ts";

test("default reminder waits six minutes even with continuous check-ins", () => {
  assert.deepEqual(defaults, { interval: 10, remind: 360, stream: true });
  const frame = {
    mode: "cli",
    started: 1,
    outputAt: 0,
    checked: 360000,
    activity: 359999,
  };
  assert.equal(pulse(frame, 360000, defaults).remind, false);
  const status = pulse(frame, 360001, defaults);
  assert(status.remind && !status.lagging && status.active);
  assert(!pulse({ ...frame, outputAt: 359991 }, 360001, defaults).remind);
  assert(!pulse({ ...frame, mode: "finished" }, 360001, defaults).remind);
  assert(!pulse(frame, 360001, { ...defaults, remind: 0 }).remind);
  assert(pulse({ ...frame, checked: 10000 }, 360001, defaults).lagging);
  assert.match(
    pulse({ ...frame, mode: "http" }, 360001, defaults).label,
    /等待直连/,
  );
});
test("分段进度按当前请求计时，真实心跳、材料活动和正文互相独立", () => {
  const progress = {phase:"extract",index:2,total:7,level:0,since:700000};
  const frame = {mode:"cli", started:1, checked:0, outputAt:0, activity:0, progress};
  assert.equal(progressText(frame), "正在提取第 2/7 段");
  assert.equal(pulse(frame,711000,defaults).lagging,false);
  assert.equal(pulse(frame,712501,defaults).lagging,true);
  const checked = {...frame,checked:1060000};
  assert.equal(pulse(checked,1060000,defaults).lagging,false);
  assert.equal(pulse(checked,1060000,defaults).remind,true);
  assert.equal(pulse({...checked,activity:1050000},1060000,defaults).quiet,10);
  assert.match(progressText({...frame,progress:{...progress,phase:"reduce",level:1}}),/合并第 1 层 · 2\/7/);
  assert.match(progressText({...frame,progress:{...progress,phase:"merge"}}),/7 段已核对，正在汇总/);
  assert.match(progressText({...frame,progress:{...progress,phase:"reuse"}}),/复用已核对/);
  const between = {...checked,progress:{...progress,settled:true}};
  assert.equal(progressText(between),"已核对 2/7 段");
  assert.equal(pulse(between,2500000,defaults).lagging,false);
  assert.equal(pulse(between,2500000,defaults).remind,false);
  assert.equal(progressText({...frame,mode:"finished"}),"");
  assert.equal(progressText({...frame,progress:undefined}),"");
});
test("initial settings, damaged storage and custom reminder intervals", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let raw;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(key) {
        assert.equal(key, monitorKey);
        return raw;
      },
    },
  });
  try {
    for (raw of [null, "broken", JSON.stringify({ ...defaults, interval: 0 })])
      assert.deepEqual(loadMonitor(), defaults);
    for (const remind of [0, 90, 360, 720]) {
      const stored = { interval: 30, stream: false, remind };
      raw = JSON.stringify(stored);
      assert.deepEqual(loadMonitor(), stored);
    }
    assert.equal(defaults.remind, 360);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});
test("monitor setting validation rejects invalid storage and fractional values", () => {
  for (const bad of [
    undefined,
    null,
    {},
    { stream: "yes" },
    { interval: -1 },
    { interval: 301 },
    { interval: 2.4 },
    { remind: Infinity },
    { remind: "360" },
    { remind: -1 },
    { remind: 86401 },
  ])
    assert(
      !validMonitor(
        bad && Object.keys(bad).length ? { ...defaults, ...bad } : bad,
      ),
    );
  assert(validMonitor({ interval: 1, remind: 0, stream: false }));
  assert(validMonitor({ interval: 300, remind: 86400, stream: true }));
});
test("partially received JSON is readable without interpreting code as new fields", () => {
  const code =
    'const name = "A";\nconst metadata = {"summary":"not a second result"};';
  const out = JSON.stringify({
    summary: "先处理表单。",
    files: [{ path: "app.js", content: code }],
  });
  for (let n = 1; n <= out.length; n++)
    assert.doesNotThrow(() => projectPreview(out.slice(0, n)));
  assert.equal(projectPreview('{"summary":"先处'), "【工作摘要】先处");
  assert.equal(
    projectPreview(out),
    "【工作摘要】先处理表单。\n\n【文件】app.js\n\n【正文】\n" + code,
  );
  assert.equal(
    projectPreview('{"summary":"有效","private":"隐藏部分"}'),
    "【工作摘要】有效",
  );
  assert.equal(projectPreview("普通输出"), "普通输出");
});

test("automatic event review can be disabled independently from local probes", () => {
  for (const report of [0, 30, 180, 1800]) assert(validMonitor({ ...defaults, report }));
  for (const report of [1, 29, 1801, 30.5]) assert(!validMonitor({ ...defaults, report }));
  assert(pulse({mode:"http",started:1,checked:360001},360001,{...defaults,report:0}).remind);
});
