// Local protocol fixture for the isolated desktop regression. The harness
// copies it alongside a guard file. Never log a prompt or use a real service.
import fs from "node:fs";
import readline from "node:readline";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const local = name => new URL(name, import.meta.url);
if (!fs.existsSync(local("fixture-only"))) process.exit(2);
const args = process.argv.slice(2);
const arg = flag => args[args.indexOf(flag) + 1];
const pictureMode = fs.existsSync(local("picture-mode"));
function images(protocol, rows, model) {
  if (!pictureMode) return;
  const ids = rows.map(bytes => createHash("sha256").update(bytes).digest("hex"));
  fs.appendFileSync(local("requests.jsonl"), JSON.stringify({protocol,ids,model,stage:"pictures"})+"\n");
}
const send = value => process.stdout.write(JSON.stringify(value) + "\n");
const docs = Array.from({length:9}, (_, i) => "chapter-" + i + ".tex");
const entry = (stage, model, title, reads) => ({
  stage, model, title, reads, writes:[], after:[],
  goal:"合成文档核对 " + title, why:"隔离客户端", accept:"公开核对标记",
});

async function answer(text, protocol, model, effort) {
  const messages = JSON.parse(text.slice(text.indexOf("\n") + 1));
  const body = messages.at(-1).content;
  if (fs.existsSync(local("delivery-mode"))) {
    const lines = body.split("\n");
    const plan = lines.find(line => line.startsWith("{") && line.includes('"workflow":'));
    const task = lines.find(line => line.startsWith("本次任务 "));
    if (!plan && !task) process.exit(29);
    const workflow = plan && JSON.parse(plan).workflow;
    const kind = plan ? "plan" : JSON.parse(task.slice("本次任务 ".length)).title;
    const facts = {
      kind, model, phases: workflow?.map(s => s.kind),
      inherited: body.includes("AC_FINDING_LAYOUT"),
      skipped: body.includes("未执行静态检查"),
      start: body.split("AC_PUBLIC_START").length - 1,
      end: body.split("AC_PUBLIC_END").length - 1,
      previous: messages.slice(0,-1).some(m => /AC_(?:PUBLIC|FINDING|ORIGINAL)/.test(m.content)),
      conversion: body.includes("使用已有分析报告直接编排实施"),
    };
    fs.appendFileSync(local("requests.jsonl"), JSON.stringify(facts)+"\n");
    if (plan) {
      await delay(300);
      return {tasks:workflow.map(({stage,kind}) => {
        const item = entry(stage, kind==="review" ? 3 : kind==="build" ? 2 : 1,
          kind, kind==="analysis" ? ["layout.txt"] : []);
        if (kind==="build") item.writes = ["result.txt"];
        return item;
      })};
    }
    if (kind==="analysis") return {summary:"AC_FINDING_LAYOUT 已核对样例布局"};
    if (fs.existsSync(local("delivery-held"))) {
      if (kind==="build") return {summary:"已形成待核验差异",files:[{path:"result.txt",content:"fixture held"}]};
      if (kind==="review") return {summary:"仅通过静态检查，待核验。",decision:"escalate",unverified:["需核验运行时布局"]};
    }
    if (kind==="build") return {summary:"已形成改动",files:[{path:"result.txt",content:"fixture delivered"}]};
    if (kind==="review") return {summary:"已核对",decision:"pass"};
    if (kind==="test") return {summary:"已查看宿主检查记录"};
    if (kind==="summary" && facts.skipped) return {
      summary:"AC_PUBLIC_START\n"+"合成结论".repeat(1300)+"\nAC_PUBLIC_END",
      gaps:["合成材料缺口"],
    };
    if (kind==="summary") return {summary:"交付合成文件，待验收"};
    process.exit(30);
  }
  if (body.includes("AC_LOCAL_SCOPE") && fs.existsSync(local("local-scope.json"))) {
    const {base,source,dest,cmd} = JSON.parse(fs.readFileSync(local("local-scope.json"),"utf8"));
    const planner = body.includes("本次计划输入如下");
    const raw = body.split("\n").find(line => line.startsWith("本次任务 "));
    const stage = planner ? 0 : JSON.parse(raw.slice("本次任务 ".length)).stage;
    const facts = {
      stage, model, listed:body.includes("额外依据.md"), source:body.includes("AC_SOURCE_OK"),
      external:body.includes("AC_EXTRA_OK"), command:body.includes("RECEIPT=AC_SOURCE_OK"),
      full:body.includes("你本人在此任务有完全权限"),
      candidate:body.includes("AC_CANDIDATE_OK"),
    };
    fs.appendFileSync(local("requests.jsonl"), JSON.stringify(facts)+"\n");
    if (body.includes("LEAD_DISCOVERY")) {
      if (planner) return {tasks:[entry(1,1,"主控核对外部资料",[])]};
      if (!facts.source) return {summary:"需要补读指定文件",read:{path:source}};
      return {summary:"已核对主控外部资料"};
    }
    if (planner) return {tasks:[
      {...entry(1,2,"查阅外部资料并生成候选",[source]),writes:[dest],commands:[cmd]},
      entry(2,3,"复核候选",[]),
      entry(3,1,"汇总交付",[]),
    ]};
    if (stage === 1) {
      if (!facts.source || !facts.full || !facts.command) process.exit(3);
      if (!facts.listed) return {summary:"核对目录",read:{path:base,offset:0}};
      if (!facts.external) return {summary:"核对额外依据",read:{path:base+"/额外依据.md",offset:0}};
      return {summary:"已核对资料并生成候选",files:[{path:dest,content:"AC_CANDIDATE_OK"}]};
    }
    if (stage === 2) return {summary:"已复核",decision:"pass"};
    return {summary:"已整理核对结论"};
  }
  if (pictureMode && body.includes("用户正在同一会话中追加指导")) return "已核对追加图片。";
  if (pictureMode && body === "PICTURE_ONLY_WIRE") return "TEST_WIRE_OK";
  const codes = [...body.matchAll(/<AC-(?:START|MID|END):([0-9a-f]{12})>/g)].map(m => m[1]);
  const guarded = body.includes("【宿主传输协议】");
  if (guarded && codes.length !== 3) process.exit(6);
  if (guarded && (!body.includes("transportComplete") || body.includes("必须将 complete 设为 false"))) process.exit(7);
  if (body.includes("AC_CODEX_WIRE") && !guarded) {
    const marks = [...body.matchAll(/<<<fresh=(\d+)>>>/g)].map(m => m[1]);
    fs.appendFileSync(local("requests.jsonl"),JSON.stringify({
      stage:"full", protocol, model, marks, bytes:Buffer.byteLength(text),
    }) + "\n");
    return {summary:marks.join("/")};
  }
  if (body.startsWith("【分段提取】")) {
    const raw = body.replace(/\n<AC-MID:[0-9a-f]+>\n/,"");
    const matches = [...raw.matchAll(/FOCUS_MIDDLE_(\d+)/g)].map(m => m[1]);
    const marks = [...raw.matchAll(/<<<fresh=(\d+)>>>/g)].map(m => m[1]);
    const candidate = body.includes("候选变更 · 字节");
    fs.appendFileSync(local("requests.jsonl"),JSON.stringify({
      stage:"segment", protocol, model, effort, matches, marks, candidate, bytes:Buffer.byteLength(text),
    }) + "\n");
    if (body.includes("AC_GUARD_CANCEL")) await delay(10000);
    for (let i=0; i<300 && fs.existsSync(local("hold-extraction")); i++) await delay(100);
    if (body.includes("AC_GUARD_BAD")) codes.pop();
    return {checks:codes, transportComplete:!candidate, answer:"已校对资料 " + marks.join(" ")};
  }
  const result = await taskAnswer(messages,body,protocol,model,effort);
  if (!guarded) return result;
  if (body.includes("AC_GUARD_TAIL")) codes[2] = "wrong";
  if (result.summary==="FIXTURE_RESULT_A") result.gaps=["未提供原始测量记录，误差待核验"];
  return {checks:codes,transportComplete:true,answer:result};
}

async function taskAnswer(messages,body,protocol,model,effort) {
  if (body.includes("AC_CODEX_WIRE")) {
    const marks = [...body.matchAll(/已校对资料 (\d+)/g)].map(m => m[1]);
    fs.appendFileSync(local("requests.jsonl"),JSON.stringify({stage:"merge",protocol,marks})+"\n");
    return {summary:marks.join("/")};
  }
  if (body.includes("AC_GUARD_")) {
    const marks = [...body.matchAll(/已校对资料 (\d+)/g)].map(m => m[1]);
    fs.appendFileSync(local("requests.jsonl"),JSON.stringify({
      stage:"merge", marks, advice:body.includes("建议最多 5000 个 Unicode 字符") && body.includes("必要时可超出建议值"),
    }) + "\n");
    return {summary:"首" + "超".repeat(6305) + "尾"};
  }
  if (body === "AC_SOLO_FIXTURE") {
    fs.appendFileSync(local("requests.jsonl"), JSON.stringify({
      model, protocol, effort, stage:"solo", prior:messages[0].content === "AC_SOLO_HISTORY",
    }) + "\n");
    await delay(950);
    return {summary:"AC_SOLO_REPLY"};
  }
  if (body.includes("AC_PARTIAL_WRITE")) {
    const correction = body.includes("不能整文件覆盖");
    fs.appendFileSync(local("requests.jsonl"), JSON.stringify({
      stage:"partial-write", correction, compressed:body.includes("自动压缩") || body.includes("【分段汇总】"),
      visible:body.includes("ALPHA_VISIBLE"), hidden:!body.includes("MIDDLE_RETAIN"),
    }) + "\n");
    const path = "write-sample.txt";
    return correction
      ? {summary:"精确替换",edits:[{path,find:"ALPHA_VISIBLE",replace:"BETA_UPDATED"}]}
      : {summary:"尝试替换",files:[{path,content:"incomplete"}]};
  }
  if (!body.includes("AC_OFFLINE_FIXTURE")) process.exit(3);
  const planner = body.includes("本次计划输入如下");
  const raw = body.split("\n").find(line => line.startsWith("本次任务 "));
  const stage = planner ? 0 : JSON.parse(raw.slice("本次任务 ".length)).stage;
  const reread = body.includes("已补读 chapter-4.tex");
  fs.appendFileSync(local("requests.jsonl"), JSON.stringify({
    model, protocol, effort, stage, reread, length:body.length,
    focused:body.includes("FOCUS_MIDDLE_4"),
    compressed:body.includes("自动压缩") || body.includes("【分段汇总】"),
    complete:docs.every((_,i) => body.includes("FOCUS_MIDDLE_" + i)),
    review:body.includes("【宿主审查协议】"),
    upstream:body.includes("FIXTURE_RESULT_A"),
    continuation:body.includes("AC_REVISION_FIXTURE"),
  }) + "\n");
  if (planner) {
    if (pictureMode && body.includes("AC_BLOCKED_PICTURE") && !body.includes("这是用户对当前未批准计划的追加要求：AC_BLOCKED_PICTURE")) process.exit(20);
    await delay(1050);
    return {tasks:[
      entry(1,2,"读取九份资料",docs),
      entry(2,3,"核对结果",[]),
      entry(3,1,"整理结论",docs),
    ]};
  }
  if (stage === 1 && !reread) {
    await delay(1700);
    return {summary:"补读", read:{path:docs[4],offset:2100}};
  }
  if (stage === 1 && reread) {
    for (let i = 0; i < 200 && fs.existsSync(local("hold-reread")); i++) await delay(100);
  }
  if (stage === 1) return {summary:"FIXTURE_RESULT_A"};
  if (stage === 2 && body.includes("误差待核验")) {
    return {summary:"已核对九份合成资料",decision:"findings",gaps:["附录缺少实验条件"]};
  }
  if (stage === 2) return {summary:"已核对合成资料", decision:"pass"};
  return {summary:"FIXTURE_RESULT_FINAL"};
}

if (args.includes("--version")) console.log("fixture 1.0.0");
else if (args.includes("help")) console.log("--status");
else if (args.includes("login")) console.log("Logged in");
else if (args.includes("models")) {
  for (const level of ["low","medium","high","xhigh"]) console.log("gemini-synthetic-" + level + "\tGemini Synthetic");
  console.log("gemini-pro-orchestrator-neon\tOrchestrator (Neon)");
} else if (pictureMode && args.includes("acp")) {
  if (!args.includes("--sandbox") || !JSON.parse(arg("--settings")).permissions.deny.includes("read_file(*)")) process.exit(10);
  const sessionId="local-synthetic";
  const mode=fs.readFileSync(local("picture-mode"),"utf8");
  const orch="gemini-pro-orchestrator-neon";
  const planner="gemini-4-neon";
  const syntheticPlanner=mode.startsWith("planner");
  const config={model:mode==="orchestrator" ? orch : syntheticPlanner ? planner : "default",
    thought_level:syntheticPlanner ? "high" : "low"};
  const offered=mode==="offer-orchestrator" || mode==="refuse-orchestrator";
  const current=()=>({
    sessionId,configOptions:Object.entries(config).map(([id,currentValue])=>({id,currentValue,
      options:id==="model" ? [{value:planner},...(offered ? [{value:orch,name:"Orchestrator (Neon)"}] : [])]
        : [{value:"medium"},{value:"high"},{value:"xhigh"}],
    })),
  });
  const catalog={availableModels:[
    {modelId:planner+"-high",name:"Gemini 4 Neon (High)"},
    {modelId:planner+"-xhigh",name:"Gemini 4 Neon (XHigh)"},
    {modelId:"gemini-4-hydrogen-medium",name:"Gemini 4 Hydrogen (Medium)"},
    ...(mode==="legacy-orchestrator" ? [{modelId:orch,name:"Orchestrator (Neon)"}]:[]),
  ]};
  for await (const line of readline.createInterface({input:process.stdin})) {
    const {id,method,params}=JSON.parse(line);
    if (method==="initialize") send({id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image:mode!=="no-image"}}}});
    if (method==="session/new") {
      if (mode==="planner-project") {
        for (let i=0;i<100 && fs.existsSync(local("hold-picture"));i++) await delay(100);
      }
      if (mode==="planner-change") {
        fs.writeFileSync(local("home/.gemini/antigravity-cli/settings.json"),JSON.stringify({
          model:"Orchestrator (Neon)",orchestrator:{planner:"Gemini 4 Neon (High)"},
        }));
      }
      send({id,result:{...current(),models:{...catalog,currentModelId:syntheticPlanner?planner+"-high":config.model}}});
    }
    if (method==="session/set_config_option" && mode!=="orchestrator") {
      if (offered && (params.configId!=="model" || params.value!==orch)) process.exit(14);
      if (syntheticPlanner && (params.configId!=="thought_level" || params.value!=="xhigh")) process.exit(15);
      if (!["wrong-model","refuse-orchestrator","planner-refuse"].includes(mode)) config[params.configId]=params.value;
      send({id,result:current()});
    }
    if (method==="session/set_model" && mode==="legacy-orchestrator") {
      if (params.sessionId!==sessionId || params.modelId!==orch) process.exit(16);
      config.model=params.modelId;
      send({id,result:{}});
      send({method:"session/update",params:{sessionId,update:{sessionUpdate:"config_option_update",configOptions:current().configOptions}}});
    }
    if (method==="session/prompt") {
      if (params.sessionId!==sessionId || params.prompt[0].type!=="text") process.exit(11);
      images("antigravity-acp",params.prompt.slice(1).map(p=>{
        if (p.type!=="image" || !p.mimeType.startsWith("image/")) process.exit(12);
        return Buffer.from(p.data,"base64");
      }),config);
      const text=mode==="planner-project"
        ? JSON.stringify(await answer(params.prompt[0].text,"antigravity-acp",config.model,config.thought_level))
        : "TEST_WIRE_OK";
      send({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
      send({id,result:{stopReason:mode==="truncated"?"max_tokens":"end_turn",usage:{inputTokens:42,outputTokens:3,totalTokens:45}}});
    }
  }
} else if (args.includes("app-server")) {
  let model, effort;
  const threadId = "thread-fixture", turnId = "turn-fixture";
  for await (const line of readline.createInterface({input:process.stdin})) {
    const {id, method, params} = JSON.parse(line);
    if (method === "initialize") send({id,result:{}});
    if (method === "model/list") send({id,result:{data:[{model:"gpt-synthetic"},{model:"gpt-synthetic-review"}]}});
    if (method === "thread/start") {
      model = params.model;
      effort = params.config.model_reasoning_effort;
      if (model === "gpt-synthetic-review") {
        // Exercise exec compatibility before turn/start, never after it.
        send({id,error:{message:"fixture exec path"}});
        continue;
      }
      send({id,result:{
        thread:{id:threadId}, model, modelProvider:"openai", isolatedDynamicTools:true,
        approvalPolicy:"never", sandbox:{type:"readOnly",networkAccess:false}, instructionSources:[],
      }});
    }
    if (method === "turn/start") {
      images("codex-app-server",params.input.slice(1).map(p=>{
        if (p.type!=="image" || !p.url.startsWith("data:image/")) process.exit(12);
        return Buffer.from(p.url.split(",")[1],"base64");
      }),model);
      send({id,result:{turn:{id:turnId}}});
      const reply = await answer(params.input[0].text,"codex-app-server",model,effort);
      send({method:"item/completed",params:{threadId,turnId,item:{type:"agentMessage",text:JSON.stringify(reply)}}});
      send({method:"turn/completed",params:{threadId,turn:{id:turnId,status:"completed",error:null}}});
    }
  }
} else if (args.includes("exec")) {
  images("codex-exec",args.flatMap((arg,i)=>arg==="--image" ? [fs.readFileSync(args[i+1])] : []),arg("--model"));
  const effort = JSON.parse(arg("-c").split("=")[1]);
  const reply = await answer(fs.readFileSync(0,"utf8"),"codex-exec",arg("--model"),effort);
  fs.writeFileSync(arg("--output-last-message"), JSON.stringify(reply));
} else if (pictureMode && args.includes("--input-format") && args.includes("--no-session-persistence")) {
  const input = JSON.parse(fs.readFileSync(0,"utf8"));
  if (arg("--input-format")!=="stream-json" || input.type!=="user" || input.message.content[0].type!=="text") process.exit(11);
  images("claude",input.message.content.slice(1).map(p=>{
    if (p.type!=="image" || p.source.type!=="base64" || !p.source.media_type.startsWith("image/")) process.exit(12);
    return Buffer.from(p.source.data,"base64");
  }),arg("--model"));
  send({type:"result",subtype:"success",is_error:false,result:"TEST_WIRE_OK"});
} else if (args.includes("--input-format")) {
  const input = JSON.parse(fs.readFileSync(0,"utf8"));
  const reply = await answer(input.message.content,"agy",arg("--model"),arg("--effort"));
  send({event:"result",result:{status:"SUCCESS",response:JSON.stringify(reply),
    ...(input.message.content.includes("AC_GUARD_CLIENT") ? {input_truncated:true} : {})}});
} else process.exit(4);
