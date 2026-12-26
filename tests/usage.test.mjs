import test from "node:test";
import assert from "node:assert/strict";
import { usageReport } from "../src/agents/projects/usage.ts";

const row = { runId:"current", label:"作者", member:1, purpose:"execute", sent:true, result:"ok" };
test("7/10 known calls excludes rejected, pending and replayed deliveries", () => {
  const rows = Array.from({length:10}, (_,i) => ({
    ...row, callId:String(i), tokens:i<7?{total:10}:null, result:i===1?"cancelled":"ok",
  }));
  const report = usageReport("current", [...rows, ...rows,
    {...row, callId:"1", sent:false, result:"pending"},
    {...row, callId:"11", sent:false, result:"rejected"},
    {...row, callId:"12", sent:false, result:"pending"},
    {...row, callId:"13", runId:"old", tokens:{total:999}},
  ]);
  assert.equal(report.text,"已知合计 70 Token，覆盖 7/10 次");
  assert.deepEqual([report.missing,report.rejected,report.pending],[3,1,1]);
  assert.equal(report.groups.size,1);
});
test("re-review is a new charge and currency and version totals never mix", () => {
  const rows=["CNY","CNY","USD","USD"].map((currency,i)=>({
    ...row, callId:String(i), purpose:i?"review":"execute", tokens:{total:i},
    estimate:{currency, version:i===3?"v2":"v1",amount:0.1},
  }));
  const report=usageReport("current",rows);
  assert.equal(report.known,4);
  assert.equal(report.groups.size,2);
  assert.equal(report.prices.size,3);
  assert.equal(report.prices.get("CNY/v1").amount,0.2);
});
test("unknown only is never rendered as a zero-priced call", () => {
  const report=usageReport("current",[{...row,callId:"p",tokens:{input:18}}]);
  assert.match(report.text,/未知.*0\/1/);
  assert.equal(report.total,undefined);
  assert.equal(report.prices.size,0);
});
