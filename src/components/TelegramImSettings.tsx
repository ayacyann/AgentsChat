import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { PaperPlaneTiltIcon } from "@phosphor-icons/react/dist/csr/PaperPlaneTilt";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BotScope } from "../botsClient";
import { useTranslation } from "../useInterfaceLanguage";
import "../styles/bot-im-channels.css";

type ChatKind = "private" | "group";
interface Destination { scope: BotScope; name: string }
interface Binding { id: string; scope: BotScope; label: string; verified: boolean }
interface Status {
  username: string | null;
  health: keyof typeof healthLabels;
  private: Binding | null;
  group: Binding | null;
}
interface Pairing { url: string | null; command: string | null; expires: number }

const healthLabels = {
  disconnected: "未连接",
  connecting: "正在连接 Telegram",
  online: "Telegram 监听在线",
  conflict: "Telegram 监听冲突，请检查机器人是否被其他程序使用",
  tokenInvalid: "Telegram 凭据不可用",
  rateLimited: "Telegram 请求受限，正在重试",
  networkError: "Telegram 网络连接失败，请检查代理",
};

const scopeKey = (scope: BotScope) => `${scope.kind}:${scope.id}`;

export function TelegramImSettings() {
  const t = useTranslation();
  const [status, setStatus] = useState<Status>();
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [configuring, setConfiguring] = useState(false);
  const [token, setToken] = useState("");
  const [choice, setChoice] = useState<Record<ChatKind, string>>({ private: "", group: "" });
  const [pending, setPending] = useState<Partial<Record<ChatKind, Pairing>>>({});
  const [time, setTime] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const marker = request.current;
      try {
        const next = await invoke<Status>("telegram_im_status");
        if (active && marker === request.current) {
          setStatus(next);
          setTime(Date.now());
        }
      } catch (reason) {
        if (active && marker === request.current) setError(String(reason));
      }
      if (active) timer = setTimeout(refresh, 2000);
    };
    void refresh();
    void invoke<Destination[]>("telegram_im_destinations").then(items => {
      if (active) setDestinations(items);
    }).catch(reason => { if (active) setError(String(reason)); });
    return () => {
      active = false;
      clearTimeout(timer);
      request.current++;
    };
  }, []);

  const mutate = async (action: () => Promise<void>) => {
    if (busy) return;
    const marker = ++request.current;
    setBusy(true);
    setError("");
    try {
      await action();
      const next = await invoke<Status>("telegram_im_status");
      if (marker === request.current) setStatus(next);
    } catch (reason) {
      if (marker === request.current) setError(String(reason));
    } finally {
      if (marker === request.current) setBusy(false);
    }
  };

  const openTelegram = async (url: string) => {
    try {
      if (new URL(url).origin !== "https://t.me") throw Error("Telegram 链接无效");
      await openUrl(url);
    } catch {
      setError(t("无法打开 Telegram 链接"));
    }
  };

  const configure = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void mutate(async () => {
      await invoke("telegram_im_configure", { token: token.trim() });
      setToken("");
      setConfiguring(false);
    });
  };

  const pair = (kind: ChatKind, scope: BotScope) => void mutate(async () => {
    const pairing = await invoke<Pairing>("telegram_im_pair", { kind, scope });
    setPending(current => ({ ...current, [kind]: pairing }));
    setCopied(false);
  });

  const remove = (kind: ChatKind | null) => void mutate(async () => {
    await invoke("telegram_im_remove", { kind });
    setPending(current => kind === "group" ? { ...current, group: undefined } : {});
  });

  const copyCommand = async (command: string) => {
    try {
      await writeText(command);
      setCopied(true);
    } catch {
      setError(t("无法复制，请选中命令后手动复制"));
    }
  };

  const renderBinding = (kind: ChatKind) => {
    const label = kind === "private" ? t("私聊") : t("群聊");
    const bound = status?.[kind];
    const selected = destinations.find(item => scopeKey(item.scope) === choice[kind])
      ?? (destinations.length === 1 ? destinations[0] : undefined);
    const pairing = pending[kind];
    const awaiting = pairing && pairing.expires * 1000 > time;
    return <div className="feishu-im-tile bot-im-binding">
      <div className="feishu-im-tile-head">
        <strong>{label}</strong>
        {bound && <span className={`feishu-im-pill ${bound.verified ? "is-success" : "is-neutral"}`}>
          {t(bound.verified ? "收发已验证" : "已绑定，等待首次回复")}
        </span>}
      </div>
      {bound ? <>
        <p>{bound.label} → {destinations.find(item => scopeKey(item.scope) === scopeKey(bound.scope))?.name ?? t("回复目标不可用")}</p>
        <p>{kind === "private" ? t("在 Telegram 私聊中直接发文字。")
          : t("用 /ask@{username} 提问，或直接回复机器人的消息。", { username: status?.username ?? "" })}</p>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => remove(kind)}>
          {t(kind === "private" ? "解除账号及群聊绑定" : "解除群聊绑定")}
        </button>
      </> : kind === "group" && !status?.private ? <p>{t("请先绑定 Telegram 私聊账号。")}</p>
        : awaiting ? <>
          {pairing.url && <>
            <p>{t("在 Telegram 点一次「开始」，然后发条消息试试。")}</p>
            <button type="button" className="btn primary" onClick={() => void openTelegram(pairing.url!)}>{t("打开 Telegram 完成绑定")}</button>
          </>}
          {pairing.command && <>
            <p>{t("把机器人加入 Telegram 群，用已绑定的账号在群里发送这条命令。")}</p>
            <code className="bot-im-command">{pairing.command}</code>
            <button type="button" className="btn secondary" onClick={() => void copyCommand(pairing.command!)}>{t(copied ? "已复制" : "复制绑定命令")}</button>
          </>}
          <p role="status">{t("等待绑定 · 命令或链接 10 分钟内有效")}</p>
          <button type="button" className="btn ghost" disabled={busy || !selected} onClick={() => selected && pair(kind, selected.scope)}>{t("重新生成绑定")}</button>
        </> : <>
          {pairing && <p role="status">{t("绑定已过期，请重新生成。")}</p>}
          <label className="bot-im-field">
            {t(kind === "private" ? "私聊回复 Bot" : "群聊回复 Bot")}
            <select value={selected ? scopeKey(selected.scope) : ""} onChange={event => setChoice(current => ({ ...current, [kind]: event.target.value }))}>
              <option value="">{t("选择 Bot 或 Bots 群聊")}</option>
              {destinations.map(item => <option key={scopeKey(item.scope)} value={scopeKey(item.scope)}>{item.name}</option>)}
            </select>
          </label>
          {!destinations.length && <p>{t("请先在 Bots 设置中配置支持只读运行的 Bot 和工作目录。")}</p>}
          <button type="button" className="btn secondary" disabled={busy || !selected} onClick={() => selected && pair(kind, selected.scope)}>
            {t(kind === "private" ? "生成私聊绑定链接" : "生成群聊绑定命令")}
          </button>
        </>}
    </div>;
  };

  return <section className="feishu-im-shell bot-im-channel" aria-labelledby="telegram-im-title">
    <header className="feishu-im-hero">
      <div className="feishu-im-hero-left">
        <span className="bot-im-channel-logo" aria-hidden="true"><PaperPlaneTiltIcon size={24} weight="fill" /></span>
        <div className="feishu-im-hero-copy">
          <div className="feishu-im-hero-title-row">
            <h3 id="telegram-im-title">Telegram</h3>
            {status && <span className={`feishu-im-pill ${status.health === "online" ? "is-success" : "is-neutral"}`} role="status">{t(healthLabels[status.health])}</span>}
          </div>
          <p>{status?.username ? `@${status.username}` : t("在 Telegram 私聊或指定群里与 CrewVela Bot 对话。")}</p>
        </div>
      </div>
      {status && !status.username && !configuring && <button type="button" className="btn secondary" onClick={() => setConfiguring(true)}>{t("连接 Telegram")}</button>}
      {status?.username && <button type="button" className="btn secondary" disabled={busy} onClick={() => remove(null)}>{t("断开 Telegram")}</button>}
    </header>
    {configuring && <form className="feishu-im-tile bot-im-binding" onSubmit={configure}>
      <p>{t("在 @BotFather 发送 /newbot，创建机器人并复制 Token。")}</p>
      <button type="button" className="btn ghost" onClick={() => void openTelegram("https://t.me/BotFather")}>{t("打开 BotFather")}</button>
      <label className="bot-im-field">
        Telegram Bot Token
        <input type="password" autoComplete="off" maxLength={200} value={token} onChange={event => setToken(event.target.value)} required />
      </label>
      <div className="feishu-im-inline">
        <button type="submit" className="btn primary" disabled={busy || !token.trim()}>{t("验证并保存")}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => { setConfiguring(false); setToken(""); }}>{t("取消")}</button>
      </div>
    </form>}
    {status?.username && <div className="feishu-im-bento">
      {renderBinding("private")}
      {renderBinding("group")}
    </div>}
    {error && <p className="feishu-im-error feishu-im-error-card" role="alert">{t(error)}</p>}
  </section>;
}
