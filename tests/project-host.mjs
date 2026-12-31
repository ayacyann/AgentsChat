// Deterministic local transport. Nothing is forwarded to a provider.
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { models } from "../src/agents/workbuddy.ts";
export async function projectHost() {
  const catalog = [...models, "mocktext/model-alpha", "mockdev/model-beta"];
  const state = {
    mode: "code",
    round: 0,
    active: 0,
    peak: 0,
    requests: [],
    missingDecisions: 0,
    offline: 0,
    leaked: false,
  };
  const server = createServer(async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }
    if (req.url === "/v1/models" && state.offline > 0) {
      state.offline--;
      req.socket.destroy();
      return;
    }
    if (req.url === "/v1/models")
      return reply(200, {
        data: catalog.map((id) => ({ id, owned_by: id.split("/")[0] })),
      });
    if (req.url !== "/v1/chat/completions" || req.method !== "POST")
      return reply(404, {});
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model, messages } = JSON.parse(raw),
      prompt = messages.at(-1).content;
    if (!catalog.includes(model)) return reply(400, {});
    if (state.mode==="brief") (state.briefs??=[]).push(messages.map(m=>m.content).join("\n"));
    if (/NEVER_SHARE_THIS|personal-notes\.txt/.test(raw))
      state.leaked = true;
    if (state.mode === "delivery-capacity") {
      const input = messages.map(m=>m.content).join("\n");
      const part = input.includes("【分段提取】");
      const final = input.includes("【分段汇总】");
      const reduction = part && input.includes("合并压缩已核对的分段记录");
      const checks = ["START","MID","END"].map(k=>input.split("<AC-"+k+":")[1]?.split(">")[0]);
      const signs = ["HISTORY_BEGIN","HISTORY_END","REFERENCE_END"].filter(k=>input.includes(k));
      state.requests.push({model,part,final,reduction,signs,bytes:Buffer.byteLength(JSON.stringify(messages))});
      const answer = part ? signs.join(" ")+" 合成".repeat(2150)
        : {summary:"完成资料核对 "+signs.join(" ")};
      const result = checks[0] ? {checks,transportComplete:true,answer} : answer;
      return reply(200,{model,choices:[{message:{role:"assistant",content:JSON.stringify(result)},finish_reason:"stop"}]});
    }
    if (state.mode === "lead-completion") {
      const input = messages.map(m => m.content).join("\n");
      if (input.includes("交付报告摘要。用户选择暂缓后续核验。")) {
        state.requests.push({title:"交付报告摘要", model});
        state.deliveryFacts = input;
        if (state.reportDelay) await sleep(state.reportDelay);
        const report = state.invalidReport ? {approved:true} : {summary:"合成核验尚未完成，可稍后单独复验。"};
        return reply(200,{model,choices:[{message:{role:"assistant",content:JSON.stringify(report)},finish_reason:"stop"}]});
      }
      const entry = label => {
        const row = input.split("\n").find(line => line.startsWith(label));
        return row && JSON.parse(row.slice(label.length));
      };
      const checks = ["START","MID","END"].map(k => input.split("<AC-"+k+":")[1]?.split(">")[0]);
      const part = input.includes("【分段提取】") || input.includes("【合并分段】");
      const task = part ? null : entry("本次任务 ");
      state.requests.push({title:part ? "part" : task?.title, model});
      if (task?.writes?.length && state.rejectRepair)
        return reply(200,{model,choices:[{message:{role:"assistant",content:"{}"},finish_reason:"stop"}]});
      let answer = {summary: "核对完成 · " + (task?.title ?? "汇总")};
      if (task?.writes?.length)
        answer.files = task.writes.map(path => ({path,content:state.contents[path]}));
      if (!part && input.includes("【宿主审查协议】")) {
        const scope = entry("本轮已确认标准与证据 ");
        Object.assign(answer,{decision:state.escalateReview?"escalate":"pass",
          taskIds:scope.allowedTaskIds,paths:scope.allowedPaths,
          evidenceRefs:scope.allowedEvidenceRefs,unverified:state.escalateReview?["待独立核对的记录"]:[]});
      }
      if (part) answer = "合成材料已核对";
      const result = checks[0] ? {checks,complete:true,answer} : answer;
      return reply(200,{model,choices:[{message:{role:"assistant",content:JSON.stringify(result)},finish_reason:"stop"}]});
    }
    if (state.mode === "paper-repair") {
      const input = messages.map(m=>m.content).join("\n");
      const markers = ["LANTERN_938","MINT_472","SAIL_615"];
      const found = markers.filter(m=>input.includes(m));
      const part = input.includes("【分段提取】");
      const merge = input.includes("【分段汇总】");
      const task = input.split("\n").find(line=>line.startsWith("本次任务 "));
      const title = part ? "part" : merge ? "merge" : task && JSON.parse(task.slice(5)).title;
      const checks = ["START","MID","END"].map(k=>input.split("<AC-"+k+":")[1]?.split(">")[0]);
      const reject = merge && (state.rejectLead || model!==models[0]);
      if (reject) checks[2]="incorrect";
      if (input.includes("DISCARDED_MERGE")) state.leaked=true;
      state.requests.push({title,model,found});
      const result = part ? {checks,complete:true,answer:"本段记录 "+found.join(" ")} :
        merge ? {checks,complete:found.length===3,answer:{summary:reject?"DISCARDED_MERGE":found.join(" ")}} :
        {summary:title+"的合成结果",...(title==="独立复核"?{approved:true}:{})};
      return reply(200,{model,choices:[{message:{role:"assistant",content:JSON.stringify(result)},finish_reason:"stop"}]});
    }
    if (state.mode === "continuity") {
      const current = JSON.parse(prompt.split("\n").find(s=>s.startsWith("本次任务 ")).slice("本次任务 ".length));
      const input = messages.map(message=>message.content).join("\n");
      state.requests.push([current.title,model,input.includes("MEMORY_A_ONLY"),input.includes("MEMORY_B_ONLY")]);
      if (current.title === "资料整理" && state.outages > 0) {
        state.outages--;
        return reply(503,{});
      }
      const result = {summary: current.title + "的合成结果", ...(current.stage === 2 ? {approved:true} : {})};
      await sleep(200);
      return reply(200, {model,choices:[{message:{role:"assistant",content:JSON.stringify(result)},finish_reason:"stop"}]});
    }
    if (state.mode === "keyboard") {
      state.requests.push([
        "message",
        model,
        messages.find((m) => m.role === "user")?.content,
      ]);
      return reply(200, {
        model,
        choices: [
          {
            message: { role: "assistant", content: "已收到换行测试 " + model },
          },
        ],
      });
    }
    if (prompt === "确认单聊路由") {
      state.requests.push(["solo", model]);
      return reply(200, {
        model,
        choices: [
          { message: { role: "assistant", content: "单聊通道 " + model } },
        ],
      });
    }
    state.active++;
    state.peak = Math.max(state.active, state.peak);
    try {
      if (prompt.startsWith("这是一次协作事件复核")) {
        state.requests.push(["pulse", model]);
        await sleep(680);
        return reply(200, { model, choices: [{ message: {role:"assistant",content:"CHECKPOINT_GUIDANCE"},
          finish_reason:"stop" }]});
      }
      const planner = prompt.includes("本次计划输入如下");
      const entry = (
        stage,
        model,
        title,
        reads = [],
        writes = [],
        after = [],
      ) => ({
        stage,
        model,
        title,
        reads,
        writes,
        after,
        goal: "执行 " + title,
        why: "独立文件与对应能力",
        accept: "按项目约定通过检查",
      });
      let out;
      if (planner) {
        state.requests.push(["plan", model]);
        const workflow = JSON.parse(
          prompt
            .split("\n")
            .find((s) => s.startsWith("{") && s.includes('"workflow"')),
        ).workflow;
        const tasks = workflow.flatMap((s, index) => {
          const n = index + 1;
          if (state.mode === "snapshot" && s.kind === "build")
            return [entry(n,1,"同长度的两个版本",[],["version.txt"])];
          if (state.mode === "modules" && s.kind === "build")
            return [
              {...entry(n,1,"导出 A",[],["export/a.txt"]),module:{name:"导出",owner:false}},
              {...entry(n,1,"导出 B",[],["export/b.txt"]),module:{name:"导出",owner:true}},
              {...entry(n,1,"生成索引",[],["index.json"]),module:{name:"索引",owner:true}},
            ];
          if (state.mode === "modules" && s.kind === "review")
            return [{...entry(n,3,"独立集成审查"),integration:{
              criterion:"逐项核对导出结果",index:{path:"index.json",exportModule:"导出"},
            }}];
          if (state.mode === "recovery" && s.kind === "analysis")
            return [
              entry(n, 1, "梳理展示内容与页面结构", [
                "brief.txt",
                "config.yaml",
              ]),
            ];
          if (state.mode === "recovery" && s.kind === "build")
            return [
              entry(n, 2, "实现页面结构与响应式样式", [], ["index.html"], [1]),
              entry(n, 1, "实现页面交互脚本", [], ["app.js"], [1]),
            ];
          if (
            s.kind === "analysis" &&
            n === 1 &&
            ["program-test", "game-test"].includes(state.mode)
          )
            return [entry(n, 1, s.title, ["arithmetic.test.mjs"])];
          if (
            s.kind === "build" &&
            ["html-page", "html-game", "html-video"].includes(state.mode)
          )
            return [entry(n, 1, s.title, [], ["index.html"])];
          if (s.kind === "build" && state.mode === "paper")
            return [
              entry(
                n,
                n === 2 ? 1 : 2,
                s.title,
                [],
                [n === 2 ? "experiment.py" : "paper.md"],
              ),
            ];
          if (s.kind === "build" && state.mode === "game")
            return [
              entry(n, 1, "渲染", [], ["view.mjs"]),
              entry(n, 2, "逻辑", [], ["logic.mjs"]),
            ];
          if (s.kind === "build" && state.mode === "quad")
            return [1, 2, 3, 4].map((k) =>
              entry(n, k, "交付 " + k, [], ["note" + k + ".md"]),
            );
          if (s.kind === "build" && state.mode === "ordered")
            return [
              entry(n, 2, "后位", [], ["second.md"]),
              entry(n, 1, "前位", [], ["first.md"]),
            ];
          if (s.kind === "build" && ["independent","pulse"].includes(state.mode))
            return [entry(n,2,"作者",["addition.md"],["src/add.mjs"])];
          if (s.kind === "build" && ["code","partial"].includes(state.mode))
            return [
              entry(n, 1, "实现加法", ["addition.md"], ["src/add.mjs"]),
              entry(n, 2, "实现倍增", ["scaling.md"], ["src/scale.mjs"]),
            ];
          if (s.kind === "build" && state.mode === "shared")
            return [
              entry(n, 1, "首轮变更", ["draft.md"], ["draft.md"]),
              entry(n, 2, "接续变更", ["draft.md"], ["DRAFT.md"]),
            ];
          if (s.kind === "build" && state.mode === "deny")
            return [entry(n, 1, "越权写入", [], ["private/secret.txt"])];
          if (s.kind === "slides")
            return [entry(n, 2, "导出演示", [], ["preview.pptx"])];
          return [
            entry(n, s.pinned || (s.kind === "summary" ? 1 : 2), s.title),
          ];
        });
        out = { tasks };
      } else {
        const row = prompt.split("\n").find((s) => s.startsWith("本次任务 "));
        const task = JSON.parse(row.slice("本次任务 ".length));
        state.requests.push([task.title, model]);
        if (state.mode === "code" && prompt.includes("--- 文件 config.yaml ·")) {
          (state.maskedReads ??= []).push({
            title: task.title, masked: /api_key: AC_MASK@/.test(prompt), mode: prompt.includes("mode: demo"),
          });
        }
        const samples = {
          "app.js": "document.documentElement.dataset.ready = 'yes';",
          "index.html":
            '<!DOCTYPE html><html lang="zh"><title>' +
            state.mode +
            "</title><main>Local fixture</main></html>",
          "experiment.py": "print(21 * 2)",
          "paper.md": "# 小型实验\\n数据待核对。",
          "view.mjs": "export const size=20;",
          "logic.mjs": "export const step=x=>x+1;",
        };
        if (state.mode === "snapshot") samples["version.txt"] = state.version;
        if (state.mode === "modules") {
          if (task.writes.includes("index.json"))
            samples["index.json"]=JSON.stringify(["export/a.txt","export/b.txt",...(state.round++===0?["missing.txt"]:[])]);
          if (task.module?.name === "导出" && messages.some(m=>m.content.includes("missing.txt"))) state.leaked=true;
          if (task.module?.name === "导出" && task.module.owner)
            state.ownerChecked=prompt.includes("你是模块「导出」的负责人") && prompt.includes("已核对 导出 A");
        }
        const files = task.writes.map((path) => ({
          path,
          content:
            samples[path] ??
            (path === "src/add.mjs"
              ? "export function add(a,b){return a+b;}\n"
              : path === "src/scale.mjs"
                ? "export function twice(x){return x*2;}\n"
                : prompt.includes("V1-EDIT")
                  ? "V2-FINAL"
                  : "V1-EDIT"),
        }));
        if (
          state.mode === "paper" &&
          task.stage > 4 &&
          !prompt.includes("旧证据不能证明")
        )
          state.stale = true;
        out = { summary: "已核对 " + task.title };
        if (prompt.includes("你负责制作真实的 PowerPoint"))
          out.slides = ["协作概览", "并发调度", "验收依据"].map((title) => ({
            title,
            points: ["界定模块与验收条件", "记录输入与产物"],
          }));
        else if (prompt.includes("只读审查本轮成果")) {
          out.approved = !(state.mode === "shared" && state.round++ === 0);
          if (!out.approved) out.summary = "请修订记录并重新验收。";
          if (state.mode === "partial" && state.round++ === 0)
            out = { approved:false, summary:"请修复 src/scale.mjs 的零值倍增并复验。" };
          if (state.mode === "paper" && state.missingDecisions < 2) {
            state.missingDecisions++;
            out = { summary: "文字表示通过，但缺少正式决定" };
          }
          if (state.mode === "undecided") out = { summary: "没有提供布尔值" };
          if (state.mode === "modules") {
            const prefix="本轮已确认标准与证据 ";
            const details=JSON.parse(prompt.split("\n").find(s=>s.startsWith(prefix)).slice(prefix.length));
            // Deliberately accept the invalid first version even though the extra entry is visible.
            (state.auditInputs??=[]).push(prompt.includes("missing.txt"));
            out={decision:state.escalate?"escalate":"pass",summary:state.escalate?"还需人工核对":"各项交付通过",taskIds:[],paths:[],repro:"",
              evidenceRefs:details.tasks.map(t=>t.evidenceId),unverified:[]};
          }
          if (state.mode === "independent") {
            const prefix="本轮已确认标准与证据 ";
            const details=JSON.parse(prompt.split("\n").find(s=>s.startsWith(prefix)).slice(prefix.length));
            if (messages.some(m=>m.content.includes("TRIAL_DIALOG"))) state.leaked=true;
            out={decision:"pass",summary:"公开核验意见",taskIds:[],paths:[],repro:"",
              evidenceRefs:[details.tests[0].evidenceId],unverified:[]};
          }
        } else if (state.mode==="pulse" && task.title==="作者" && !prompt.includes("CHECKPOINT_GUIDANCE")) {
          out={checkpoint:"blocked",summary:"请确认零输入时的约定"};
        } else if (state.mode === "snapshot" && task.writes.includes("example.mjs")) {
          (state.protectedEdits ??= []).push(prompt.includes("api_key: AC_MASK@") && prompt.includes("const n = 1;"));
          out.edits = [{ path:"example.mjs", find:"const n = 1;", replace:"const n = 2;" }];
        } else if (files.length) out.files = files;
      }
      await sleep(planner ? 180 : out.files ? 1050 : 280);
      return reply(200, {
        model,
        usage: {prompt_tokens:10000, prompt_tokens_details:{cached_tokens:8000},
          completion_tokens:100, total_tokens:10100},
        choices: [
          {
            message: { role: "assistant", content: JSON.stringify(out) },
            finish_reason: "stop",
          },
        ],
      });
    } catch (e) {
      console.error(e);
      reply(400, {});
    } finally {
      state.active--;
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    state,
    url: "http://127.0.0.1:" + server.address().port,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
