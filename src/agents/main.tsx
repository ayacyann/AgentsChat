import { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowUp,
  ArrowsClockwise,
  Plus,
  ChatsCircle,
  UsersThree,
  Trash,
  CheckCircle,
  Flask,
  ArrowsLeftRight,
  Stop,
  Copy,
  SidebarSimple,
} from "@phosphor-icons/react";
import { MarkdownBody } from "../components/MarkdownBody";
import {
  models,
  parseReply,
  validate,
  type Model,
  type Transport,
  type Reply,
  type Message,
} from "./workbuddy.ts";
import { Routes, through } from "./Routes";
import {
  type Preferences,
  type Route,
  type Slots,
  type Engine,
  clientIds,
  defaults,
  preset,
  builtin,
  labels,
  quickRoutes,
  defaultTitle,
  describeRoute,
  sameConnection,
} from "./engines";
import { useInventory } from "./inventory";
import { runTeam, lenses } from "./team";
import "./room.css";

const [deep, glm] = models;

import { Portrait } from "./Portrait";

const native = isTauri();
async function api(path: string, input?: unknown) {
  const r = await fetch(
    "/api/" + path,
    input
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : {},
  );
  if (!r.headers.get("content-type")?.includes("json"))
    throw Error("请使用 npm start 启动本机网关");
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "网关错误");
  return data;
}
const send: Transport = async (body) => {
  validate(body);
  if (!native) return api("chat", body);
  const start = Date.now();
  return parseReply(
    await invoke("workbuddy_chat", { ...body }),
    body.model,
    Date.now() - start,
  );
};
type Row = {
  text: string;
  extra?: Route;
  model?: Model;
  stage?: string;
  elapsed?: number;
  usage?: number;
};
type Thread = {
  extra?: Route[];
  id: string;
  mode: Model | "team";
  slots: Slots;
  rows: Row[];
  lead: Model;
};
const fresh = (mode: Thread["mode"] = "team", lead: Model = deep): Thread => ({
  id: crypto.randomUUID(),
  mode,
  lead,
  slots: { ...defaults },
  rows: [],
});
const storage = "agentschat.rooms.2";
function initial(): Thread[] {
  try {
    const data = JSON.parse(localStorage.getItem(storage) || "[]");
    if (Array.isArray(data) && data.length) return data;
  } catch {}
  return [fresh()];
}
function App() {
  const [threads, setThreads] = useState(initial);
  const [active, select] = useState(threads[0].id);
  const thread = threads.find((t) => t.id === active) ?? threads[0];
  const { mode, lead, rows, extra = [] } = thread;
  const [prefs, save] = useState<Preferences>(() =>
    JSON.parse(localStorage.getItem("agentschat.names") || "{}"),
  );
  const withPref = (r: Route) => ({ ...r, ...prefs[r.id] });
  const title = (r: Route) =>
    withPref(r).displayName?.trim() || defaultTitle(r);

  const [custom, setCustom] = useState<Route[]>(() =>
    JSON.parse(localStorage.getItem("agentschat.routes") || "[]"),
  );
  const inventory = useInventory(native, () => api("models"), custom);
  const { reports, checking, detected, proxy, refresh, routeIssue, markLogin } =
    inventory;
  const [dialog, show] = useState<Engine | null>(null);
  const options = native
    ? [...quickRoutes(reports, proxy, custom), ...custom]
    : preset;
  function resolveSeat(r: Route) {
    if (
      !rows.length &&
      native &&
      [
        "magpie-0",
        "magpie-1",
        "dsh-flash",
        "quick-workbuddy-glm",
        "quick-workbuddy-deepseek",
        "quick-zcode-glm",
      ].includes(r.id)
    ) {
      return withPref(
        options.find((item) => item.id === r.id && item.model === r.model) ?? r,
      );
    }
    return withPref(r);
  }
  const slots: Slots = {
    [deep]: resolveSeat(thread.slots[deep]),
    [glm]: resolveSeat(thread.slots[glm]),
  } as Slots;
  const name = (m: Model) => title(slots[m]);
  const describe = (m: Model) => describeRoute(slots[m]);
  const inPool = (r: Route) =>
    options.some((o) => o.id === r.id && sameConnection(o, r));
  function reason(r: Route) {
    if (!inPool(r))
      return (
        routeIssue(r) ||
        (r.id.startsWith("linked-")
          ? "代理绑定已变化，请重新选取"
          : "此通道已删除")
      );
    return routeIssue(r);
  }
  const routeReady = (r: Route) => !reason(r);
  const isReady = (m: Model) => routeReady(slots[m]);
  const deliver = (r: Route, messages: Message[], signal?: AbortSignal) => {
    if (builtin(r)) return send({ messages, model: r.model as Model }, signal);
    return through(r, messages).catch((err) => {
      if (r.auth === "client" && /要求登录|请重新登录/.test(String(err)))
        markLogin(r.engine);
      throw err;
    });
  };
  const team = mode === "team";
  const reviewer = lead === deep ? glm : deep;

  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pool, setPool] = useState(window.innerWidth >= 1080);
  const [testing, test] = useState("");
  const [trials, record] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  useEffect(() => {
    record({});
  }, [inventory.tick]);
  const [copied, setCopied] = useState(-1);
  const [unsaved, setUnsaved] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const busy = !!status || !!testing;
  const participating = team
    ? [slots[lead], slots[reviewer], ...extra]
    : [slots[mode]];
  const identical =
    new Set(participating.map((r) => r.id)).size !== participating.length;
  const ready = team
    ? !identical && participating.every(routeReady)
    : isReady(mode);
  function rescan() {
    record({});
    setError("");
    void refresh();
  }
  async function testRoute(route: Route) {
    if (busy || !routeReady(route)) return;
    if (
      !confirm(
        "向 " +
          describeRoute(route) +
          " · " +
          title(route) +
          " 发送一条随机短码进行测试？仅发送测试文字，可能消耗少量额度。",
      )
    )
      return;
    test(route.id);
    const code = "AC" + crypto.randomUUID().slice(0, 6).toUpperCase();
    try {
      const result = await deliver(route, [
        {
          role: "user",
          content:
            "连通性检查。只回复以下短码，不要加标点，不要调用工具。" + code,
        },
      ]);
      const ok = result.text.trim() === code;
      record((prev) => ({
        ...prev,
        [route.id]: {
          ok,
          message: ok
            ? "测试通过 · " + (result.elapsed / 1000).toFixed(1) + " s"
            : "已收到回复，但未准确返回短码",
        },
      }));
    } catch (e) {
      record((prev) => ({
        ...prev,
        [route.id]: { ok: false, message: String(e) },
      }));
    } finally {
      test("");
    }
  }
  function testButton(r: Route) {
    const why = reason(r);
    const result = trials[r.id];
    return (
      <div className="connection-status">
        <small
          data-outcome={
            why ? "off" : result ? (result.ok ? "ok" : "fail") : "ready"
          }
        >
          {why || (testing === r.id ? "等待回复…" : result?.message) || (
            <>
              <CheckCircle weight="fill" />
              {builtin(r)
                ? "已发现"
                : r.auth === "client"
                  ? "本机配置"
                  : "已配置"}
            </>
          )}
        </small>
        <button
          title={why || "仅发送一条测试消息"}
          aria-label={"测试 " + title(r)}
          disabled={busy || !!why}
          onClick={() => testRoute(r)}
        >
          测试
        </button>
      </div>
    );
  }

  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify(threads));
      setUnsaved(false);
    } catch {
      setUnsaved(true);
    }
  }, [threads]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
    setCopied(-1);
  }, [rows, status, error]);
  function create(next: Thread["mode"], selected?: Route) {
    if (busy) return;
    const t = fresh(next, lead);
    if (models.every((m) => inPool(slots[m]))) t.slots = { ...slots };
    if (selected && next !== "team") t.slots[next] = selected;
    if (next === "team") t.extra = extra.filter(inPool);
    setThreads((prev) => [t, ...prev.filter((p) => p.rows.length)]);
    select(t.id);
    setInput("");
    setError("");
  }
  function change(update: (t: Thread) => Thread) {
    setThreads((prev) => prev.map((t) => (t.id === thread.id ? update(t) : t)));
  }
  async function run() {
    const task = input.trim();
    if (!task || !ready || busy || abort.current) return;
    if (
      !rows.length &&
      participating.some((r) => !builtin(r)) &&
      !confirm(
        "本会话将把消息" +
          (team ? "及成员回复" : "") +
          "发送到以下通道，可能消耗额度。确认授权？\n" +
          participating
            .map((r) => {
              return (
                r.provider +
                " · " +
                labels[r.engine] +
                " · " +
                r.model +
                "\n" +
                (r.base ||
                  (r.engine === "perplexity"
                    ? "Perplexity Computer 云端临时会话"
                    : "使用客户端当前账号与配置"))
              );
            })
            .join("\n"),
      )
    )
      return;
    const control = new AbortController();
    abort.current = control;
    const append = (r: Row) => change((t) => ({ ...t, rows: [...t.rows, r] }));
    change((t) => ({ ...t, slots, rows: [...t.rows, { text: task }] }));
    setError("");
    setInput("");
    try {
      if (team) {
        const past = rows
          .filter((r) => !r.model || r.stage === "定稿")
          .slice(-6)
          .map((r) => (r.model ? "定稿" : "用户") + "：" + r.text)
          .join("\n")
          .slice(-4000);
        await runTeam(
          past ? "本会话最近记录：\n" + past + "\n本轮请求：" + task : task,
          slots[lead],
          [slots[reviewer], ...extra],
          deliver,
          (stage, r, reply) => {
            const slot = models.find((m) => slots[m].id === r.id);
            if (reply)
              append({
                ...reply,
                model: slot ?? reviewer,
                extra: slot ? undefined : r,
                stage,
              });
            else setStatus(title(r) + " 正在" + stage);
          },
          control.signal,
        );
      } else {
        setStatus(name(mode) + " 正在回复");
        const history: Message[] = rows.slice(-20).map((r) => ({
          role: r.model ? "assistant" : "user",
          content: r.text,
        }));
        const reply = await deliver(
          slots[mode],
          [...history, { role: "user", content: task }],
          control.signal,
        );
        if (!control.signal.aborted) append({ ...reply, model: mode });
      }
    } catch (e) {
      if (!control.signal.aborted) setError(String(e) + "。可修改后重新发送。");
    } finally {
      if (control.signal.aborted)
        setError("已停止后续派发，当前请求可能已计费。");
      setStatus("");
      abort.current = null;
    }
  }
  return (
    <div className={"shell" + (pool ? " open" : "")}>
      <nav>
        <div className="logo">
          <ChatsCircle size={26} weight="fill" />
          AgentsChat
        </div>
        <button className="new" disabled={busy} onClick={() => create("team")}>
          <Plus size={17} />
          新建协作
        </button>
        <small>单独对话</small>
        {models.map((m) => (
          <button disabled={busy} key={m} onClick={() => create(m)}>
            <Portrait route={slots[m]} size={28} />
            <span>{name(m)}</span>
          </button>
        ))}
        <button disabled={!native || busy} onClick={() => show("codex")}>
          <Plus size={18} />
          配置供应商
        </button>
        <small>最近会话</small>
        <section>
          {threads.map((t) => (
            <button
              key={t.id}
              className={thread.id === t.id ? "chosen" : ""}
              disabled={busy}
              onClick={() => {
                select(t.id);
                setInput("");
                setError("");
              }}
            >
              {t.mode === "team" ? (
                <UsersThree size={18} />
              ) : (
                <Portrait route={withPref(t.slots[t.mode])} size={20} />
              )}
              <span>{t.rows[0]?.text || "新会话"}</span>
            </button>
          ))}
        </section>
        <footer>
          本机保存 · {native ? "桌面版" : "Web 版"}
          <br />
          基于 CrewVela · MIT
        </footer>
      </nav>
      <main>
        <header>
          <strong>
            {team
              ? extra.length
                ? participating.length + " 人协作"
                : "双模型协作"
              : name(mode)}
          </strong>
          <button
            aria-label="删除会话"
            disabled={busy}
            onClick={() => {
              if (!confirm("从本机删除本会话？")) return;
              const left = threads.filter((t) => t.id !== thread.id);
              if (!left.length) left.push(fresh());
              setThreads(left);
              select(left[0].id);
              setError("");
              setInput("");
            }}
          >
            <Trash size={18} />
          </button>
          <button aria-label="切换模型池" onClick={() => setPool(!pool)}>
            <SidebarSimple size={21} />
          </button>
        </header>
        <section className="feed">
          {!rows.length && (
            <div className="intro">
              <div>
                {participating.map((r, i) => (
                  <Portrait key={i} route={withPref(r)} size={76} />
                ))}
              </div>
              <h1>
                {team
                  ? extra.length
                    ? "多人审查，汇总定稿"
                    : "两位成员，一份定稿"
                  : "和" + name(mode) + "聊聊"}
              </h1>
              <p>
                {team
                  ? name(lead) +
                    "起草，" +
                    name(reviewer) +
                    (extra.length
                      ? "等 " + (extra.length + 1) + " 位成员"
                      : "") +
                    "独立审查，再由" +
                    name(lead) +
                    "修订。"
                  : "当前对话只发送给 " + name(mode)}
              </p>
              <button
                onClick={() =>
                  setInput(
                    team
                      ? "为一个待办清单应用设计三个验收用例，包含边界情况。"
                      : "请用一句话介绍你可以帮我做什么。",
                  )
                }
              >
                <Flask />
                试试示例任务
              </button>
            </div>
          )}
          {rows.map((r, i) =>
            r.model ? (
              <article key={i}>
                <Portrait
                  route={withPref(r.extra ?? slots[r.model])}
                  size={46}
                />
                <div>
                  <b>{title(r.extra ?? slots[r.model])}</b>{" "}
                  {r.stage && <em>{r.stage}</em>}{" "}
                  <small>
                    {describeRoute(r.extra ?? slots[r.model])} ·{" "}
                    {((r.elapsed || 0) / 1000).toFixed(1)} s{" "}
                    {r.usage ? " · " + r.usage + " tokens" : ""}
                  </small>
                  <MarkdownBody
                    components={{
                      img: () => null,
                      a: ({ children }) => <span>{children}</span>,
                    }}
                  >
                    {r.text}
                  </MarkdownBody>
                  <button
                    className="copy"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(r.text);
                        setCopied(i);
                      } catch {
                        setError("请选中文本手动复制");
                      }
                    }}
                  >
                    <Copy />
                    {copied === i ? "已复制" : "复制"}
                  </button>
                </div>
              </article>
            ) : (
              <div className="mine" key={i}>
                {r.text}
              </div>
            ),
          )}
          {status && <p className="wait">{status}…</p>}
          {(error || unsaved) && (
            <p role="alert">
              {error} {unsaved && "本地存储已满，当前内容尚未保存。"}
            </p>
          )}
          <div ref={bottom} />
        </section>
        <div className="input">
          <textarea
            aria-label="输入消息"
            placeholder="输入消息，Enter 发送，Shift + Enter 换行"
            maxLength={8000}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void run();
              }
            }}
          />
          <div>
            <small>
              {checking && !ready
                ? "正在检查模型"
                : identical
                  ? "请为每名成员选择不同通道"
                  : !ready
                    ? "请检查所需模型和客户端"
                    : team
                      ? "本轮最多 " + (3 + extra.length) + " 次调用"
                      : "本轮 1 次调用"}{" "}
              · 仅文本
            </small>
            {status ? (
              <button
                onClick={() => {
                  abort.current?.abort();
                  setStatus("等待当前调用结束");
                }}
              >
                <Stop />
                停止接力
              </button>
            ) : (
              <button
                aria-label="发送"
                className="send"
                disabled={busy || !input.trim() || !ready}
                onClick={run}
              >
                <ArrowUp weight="bold" size={21} />
              </button>
            )}
          </div>
        </div>
        <footer>
          {team
            ? describe(lead) +
              " ↔ " +
              describe(reviewer) +
              (extra.length ? " 等" : "")
            : describe(mode)}{" "}
          · 可能消耗额度
        </footer>
      </main>
      {pool && (
        <aside>
          <header>
            <strong>
              模型池 · {participating.filter(routeReady).length}/
              {participating.length}
            </strong>
            <button
              className="recheck"
              disabled={checking || busy}
              onClick={rescan}
              title="重新检测客户端、代理、账号与凭据"
              aria-label="重新检测"
            >
              <ArrowsClockwise size={16} className={checking ? "turn" : ""} />
              {checking ? "检测中" : "重新检测"}
            </button>
            <button className="close" onClick={() => setPool(false)}>
              关闭
            </button>
          </header>
          {native && (
            <button
              className="pool-clients"
              onClick={() => show("codex")}
              disabled={busy}
            >
              <div>
                <b>
                  本机 Agent · {detected}/{clientIds.length}
                </b>
                <small>{inventory.gatewayText}</small>
              </div>
              <span>
                <Plus size={14} /> 管理
              </span>
            </button>
          )}
          <div className="source">
            <b>成员与执行通道</b>
            <small>
              {rows.length
                ? "本会话已锁定，新建后可切换"
                : "选择供应商、模型和执行方式"}
            </small>
          </div>
          {models.map((m) => (
            <div key={m} className="card">
              <div>
                <Portrait route={slots[m]} />
                <b>{name(m)}</b>
                <em>
                  {team
                    ? m === lead
                      ? "起草 · 定稿"
                      : "审查"
                    : m === mode
                      ? "当前对话"
                      : "待命"}
                </em>
              </div>
              <small>{describe(m)}</small>
              <select
                aria-label={"通道 " + m}
                value={inPool(slots[m]) ? slots[m].id : ""}
                disabled={busy || !!rows.length}
                onChange={(e) => {
                  const r = options.find((o) => o.id === e.target.value)!;
                  change((t) => ({ ...t, slots: { ...t.slots, [m]: r } }));
                }}
              >
                {!inPool(slots[m]) && (
                  <option value="" disabled>
                    {title(slots[m])} · 暂不可用
                  </option>
                )}
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {labels[o.engine]} ·{" "}
                    {o.model === "@default" ? "默认" : title(o)}
                    {o.auth === "client" ? " · 本机" : " · " + o.provider}
                    {routeReady(o) ? "" : "（" + reason(o) + "）"}
                  </option>
                ))}
              </select>
              {testButton(slots[m])}
            </div>
          ))}
          {team &&
            extra.map((r, i) => (
              <div className="card" key={r.id}>
                <div>
                  <Portrait route={withPref(r)} />
                  <b>{title(r)}</b>
                  <em>审查 {i + 2}</em>
                </div>
                <p>
                  {labels[r.engine]} · {r.model}
                </p>
                <small>{lenses[i + 1]}</small>
                {testButton(r)}
                {!rows.length && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      change((t) => ({
                        ...t,
                        extra: extra.filter((e) => e.id !== r.id),
                      }))
                    }
                  >
                    移除
                  </button>
                )}
              </div>
            ))}
          {team && native && !rows.length && extra.length < 4 && (
            <select
              aria-label="增加审查成员"
              value=""
              disabled={busy}
              onChange={(e) => {
                const r = options.find((o) => o.id === e.target.value);
                if (r) change((t) => ({ ...t, extra: [...extra, r] }));
              }}
            >
              <option value="" disabled>
                ＋ 增加审查成员
              </option>
              {options
                .filter((o) => !participating.some((r) => r.id === o.id))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {labels[o.engine]} ·{" "}
                    {o.model === "@default" ? "默认" : title(o)}
                    {o.auth === "client" ? " · 本机" : " · " + o.provider}
                    {routeReady(o) ? "" : "（" + reason(o) + "）"}
                  </option>
                ))}
            </select>
          )}
          {team && (
            <button
              className="swap"
              disabled={busy}
              onClick={() => change((t) => ({ ...t, lead: reviewer }))}
            >
              <ArrowsLeftRight />
              交换分工
            </button>
          )}
          <hr />
          <p>调度规则</p>
          <small>起草 → 独立审查 → 定稿。串行执行，不自动更换来源。</small>
          {native && (
            <small>
              已安装只表示客户端可以启动。请先测试所选模型的实际回复。
            </small>
          )}
        </aside>
      )}
      {dialog && (
        <Routes
          key={dialog}
          initialEngine={dialog}
          inventory={inventory}
          options={options}
          onUse={(r) => create(deep, r)}
          onTest={testRoute}
          testing={testing}
          trials={trials}
          prefs={prefs}
          savePrefs={(val) => {
            localStorage.setItem("agentschat.names", JSON.stringify(val));
            save(val);
          }}
          custom={custom}
          update={(routes) => {
            localStorage.setItem("agentschat.routes", JSON.stringify(routes));
            setCustom(routes);
          }}
          close={() => show(null)}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
