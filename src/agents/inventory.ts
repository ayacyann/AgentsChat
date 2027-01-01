import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  clientIds,
  installed,
  emptyGateway,
  canProxy,
  disabledReason,
  gatewayLabels,
  isMagpie,
  statusLabels,
  type Client,
  type Report,
  type Reports,
  type Credentials,
  type Engine,
  type Gateway,
  type Route,
} from "./engines";

const INVENTORY_CACHE_KEY = "agentschat.inventory-cache.1";
const INVENTORY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type CachedInventory = {
  reports: Reports;
  proxy: Gateway;
  checkedAt: string;
  savedAt: number;
};

function readInventoryCache(): CachedInventory | null {
  try {
    const raw = localStorage.getItem(INVENTORY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedInventory>;
    if (
      !parsed ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > INVENTORY_CACHE_TTL_MS ||
      !parsed.reports ||
      typeof parsed.reports !== "object" ||
      !parsed.proxy ||
      typeof parsed.proxy !== "object"
    ) {
      return null;
    }
    return {
      reports: parsed.reports as Reports,
      proxy: { ...emptyGateway, ...parsed.proxy } as Gateway,
      checkedAt: typeof parsed.checkedAt === "string" ? parsed.checkedAt : "",
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

function writeInventoryCache(reports: Reports, proxy: Gateway, checkedAt: string) {
  try {
    const payload: CachedInventory = {
      reports,
      proxy: { ...proxy, status: proxy.status === "loading" ? "offline" : proxy.status },
      checkedAt,
      savedAt: Date.now(),
    };
    localStorage.setItem(INVENTORY_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors for optional cache.
  }
}

export function useInventory(
  native: boolean,
  webModels: () => Promise<string[]>,
  custom: Route[],
) {
  const initialCache = native ? readInventoryCache() : null;
  const [reports, setReports] = useState<Reports>(() => initialCache?.reports ?? {});
  const [proxy, setProxy] = useState<Gateway>(() => initialCache?.proxy ?? emptyGateway);
  const [credentials, setCredentials] = useState<Credentials>({});
  const [checking, setChecking] = useState(true);
  const [scanError, setScanError] = useState("");
  const [tick, advance] = useState(0);
  const [checkedAt, stamp] = useState(() => initialCache?.checkedAt ?? "");
  const inProgress = useRef(false);
  const latestReports = useRef<Reports>(reports);
  const latestProxy = useRef<Gateway>(proxy);
  latestReports.current = reports;
  latestProxy.current = proxy;

  function markLogin(engine: Engine) {
    if (engine !== "direct")
      setReports((prev) => ({
        ...prev,
        [engine]: {
          ...prev[engine],
          status: "login",
          hint: "本机通道要求登录。可在终端完成登录后复检，或使用兼容的代理。",
        },
      }));
  }
  async function refresh(only?: Client) {
    if (inProgress.current) return;
    inProgress.current = true;
    setChecking(true);
    setProxy((prev) => (prev.status === "online" ? prev : { ...prev, status: "loading" }));
    setScanError("");
    advance((n) => n + 1);
    async function inspect(engine: Client) {
      let report: Report;
      try {
        report = await invoke<Report>("inspect_agent", { engine });
      } catch {
        report = {
          status: "error",
          hint: "无法读取客户端信息，请检查安装或重新检测。",
        };
      }
      setReports((prev) => {
        const next = { ...prev, [engine]: report };
        latestReports.current = next;
        return next;
      });
      return report;
    }
    async function discoverClients() {
      if (!native) return;
      if (only) {
        setReports((prev) => ({
          ...prev,
          [only]: { ...prev[only], status: "scanning" },
        }));
        return inspect(only);
      }
      try {
        const present =
          await invoke<Partial<Record<Client, boolean>>>("available_agents");
        setReports((prev) =>
          Object.fromEntries(
            clientIds.map((e) => [
              e,
              present[e]
                ? prev[e]?.status && prev[e]?.status !== "missing" && prev[e]?.status !== "scanning"
                  ? prev[e]
                  : { ...prev[e], status: "scanning" }
                : { status: "missing" },
            ]),
          ),
        );
        const preferred = new Set(custom.map((r) => r.engine));
        const ordered = clientIds
          .filter((e) => present[e])
          .sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)));
        await Promise.all(ordered.map(inspect));
      } catch {
        setReports(
          Object.fromEntries(clientIds.map((e) => [e, { status: "error" }])),
        );
        setScanError("无法读取客户端列表，请重新检测。");
      }
    }
    async function discoverModels() {
      try {
        const nextProxy: Gateway = native
          ? await invoke<Gateway>("inspect_magpie")
          : { ...emptyGateway, status: "online", models: await webModels() };
        latestProxy.current = nextProxy;
        setProxy(nextProxy);
      } catch {
        const offline = { ...emptyGateway, status: "offline" as const };
        latestProxy.current = offline;
        setProxy(offline);
      }
    }
    async function checkKeys() {
      const routes = custom.filter((r) => !["none", "client"].includes(r.auth));
      if (!native || !routes.length) {
        setCredentials({});
        return;
      }
      try {
        setCredentials(
          await invoke<Credentials>("credential_status", { routes }),
        );
      } catch {
        setCredentials({});
        setScanError("无法查询系统凭据，需通过测试确认。");
      }
    }
    try {
      const [report] = await Promise.all([
        discoverClients(),
        discoverModels(),
        checkKeys(),
      ]);
      return report;
    } finally {
      const doneAt = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      stamp(doneAt);
      if (native) writeInventoryCache(latestReports.current, latestProxy.current, doneAt);
      setChecking(false);
      inProgress.current = false;
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const detected = clientIds.filter(
    (e) => installed(reports, e) && reports[e]?.status !== "scanning",
  ).length;
  const connected = clientIds.filter(
    (e) => installed(reports, e) && proxy.bindings[e]?.resolved,
  ).length;
  const routeIssue = (r: Route) =>
    disabledReason(r, reports, proxy, credentials);
  const customReady = (engine: Engine) =>
    custom.some(
      (r) =>
        r.engine === engine &&
        !isMagpie(r) &&
        r.auth !== "client" &&
        credentials[r.id] !== false,
    );
  const savedProxy = (engine: Engine) =>
    custom.some((r) => r.engine === engine && isMagpie(r) && !routeIssue(r));
  function badge(e: Client) {
    const status = reports[e]?.status || "scanning";
    const origin = { state: status, text: statusLabels[status] };
    if (status === "scanning" || status === "missing" || status === "error")
      return origin;
    if (canProxy(e, proxy)) {
      if (proxy.bindings[e]?.resolved)
        return { state: "linked", text: "已接代理" };
      if (proxy.bindings[e]?.state === "catalog")
        return { state: "linked", text: "目录已接入" };
      if (savedProxy(e)) return { state: "linked", text: "代理已配" };
    }
    if (customReady(e)) return { state: "configured", text: "自定义 API" };
    if (status === "authorized") return origin;
    if (proxy.bindings[e] && proxy.status !== "loading")
      return { state: "login", text: "代理待查" };
    return origin;
  }
  const gatewayText =
    "Magpie " +
    (proxy.status === "online"
      ? "目录 " + proxy.models.length + " 个模型 · " + connected + " 个绑定"
      : gatewayLabels[proxy.status]);
  return {
    reports,
    checking,
    proxy,
    credentials,
    scanError,
    detected,
    online: proxy.models,
    refresh,
    markLogin,
    checkedAt,
    tick,
    routeIssue,
    badge,
    connected,
    gatewayText,
    customReady,
    savedProxy,
  };
}
export type Inventory = ReturnType<typeof useInventory>;
