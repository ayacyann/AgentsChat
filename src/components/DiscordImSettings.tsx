import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { DiscordLogoIcon } from "@phosphor-icons/react/dist/csr/DiscordLogo";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { BotScope } from "../botsClient";
import { useTranslation } from "../useInterfaceLanguage";
import "../styles/bot-im-channels.css";

type Kind = "private" | "channel";
interface Destination { scope: BotScope; name: string }
interface Binding { id: string; label: string; scope: BotScope; verified: boolean; url: string }
interface Status {
  username: string | null;
  inviteUrl: string | null;
  health: keyof typeof healthLabels;
  private: Binding | null;
  channel: Binding | null;
}
interface Pairing { command: string; expires: number }

const healthLabels = {
  disconnected: "未连接",
  connecting: "正在连接 Discord",
  online: "Discord 监听在线",
  tokenInvalid: "Discord 凭据或连接权限不可用",
  networkError: "Discord 网络连接失败，请检查代理",
};

const keyOf = (scope: BotScope) => `${scope.kind}:${scope.id}`;

export function DiscordImSettings() {
  const t = useTranslation();
  const [status, setStatus] = useState<Status>();
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [configuring, setConfiguring] = useState(false);
  const [token, setToken] = useState("");
  const [selected, setSelected] = useState<Record<Kind, string>>({ private: "", channel: "" });
  const [pending, setPending] = useState<Partial<Record<Kind, Pairing>>>({});
  const [time, setTime] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<Kind>();
  const request = useRef(0);
  const changing = useRef(false);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (!changing.current) {
        const marker = request.current;
        try {
          const next = await invoke<Status>("discord_im_status");
          if (alive && request.current === marker) {
            setStatus(next);
            setTime(Date.now());
          }
        } catch (reason) {
          if (alive && request.current === marker) setError(String(reason));
        }
      }
      if (alive) timer = setTimeout(refresh, 2000);
    };
    void refresh();
    void invoke<Destination[]>("discord_im_destinations").then(items => {
      if (alive) setDestinations(items);
    }).catch(reason => { if (alive) setError(String(reason)); });
    return () => {
      alive = false;
      request.current++;
      clearTimeout(timer);
    };
  }, []);

  const mutate = async (action: () => Promise<void>) => {
    if (changing.current) return;
    changing.current = true;
    const marker = ++request.current;
    setBusy(true);
    setError("");
    try {
      await action();
      const next = await invoke<Status>("discord_im_status");
      if (request.current === marker) setStatus(next);
    } catch (reason) {
      if (request.current === marker) setError(String(reason));
    } finally {
      changing.current = false;
      if (request.current === marker) setBusy(false);
    }
  };

  const configure = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void mutate(async () => {
      await invoke("discord_im_configure", { token: token.trim() });
      setToken("");
      setConfiguring(false);
    });
  };

  const openDiscord = async (url: string) => {
    try {
      if (new URL(url).origin !== "https://discord.com") throw Error();
      await openUrl(url);
    } catch {
      setError(t("无法打开 Discord 链接"));
    }
  };

  const begin = (kind: Kind, scope: BotScope) => void mutate(async () => {
    const next = await invoke<Pairing>("discord_im_pair", { kind, scope });
    setPending(current => ({ ...current, [kind]: next }));
    setTime(Date.now());
    setCopied(undefined);
  });

  const remove = (kind: Kind | null) => void mutate(async () => {
    await invoke("discord_im_remove", { kind });
    setPending(current => kind === "channel" ? { ...current, channel: undefined } : {});
  });

  const copy = async (kind: Kind, command: string) => {
    try {
      await writeText(command);
      setCopied(kind);
    } catch {
      setError(t("无法复制，请选中命令后手动复制"));
    }
  };

  const renderRoute = (kind: Kind) => {
    const isPrivate = kind === "private";
    const bound = status?.[kind];
    const scope = destinations.find(item => keyOf(item.scope) === selected[kind])?.scope
      ?? (destinations.length === 1 ? destinations[0].scope : undefined);
    const pairing = pending[kind];
    const pairingActive = pairing && pairing.expires * 1000 > time;
    return <div className="feishu-im-tile bot-im-binding">
      <div className="feishu-im-tile-head">
        <strong>{t(isPrivate ? "私聊" : "服务器频道")}</strong>
        {bound && <span className={`feishu-im-pill ${bound.verified ? "is-success" : "is-neutral"}`}>
          {t(bound.verified ? "收发已验证" : "已绑定，等待首次回复")}
        </span>}
      </div>
      {bound ? <>
        <p>{bound.label} → {destinations.find(item => keyOf(item.scope) === keyOf(bound.scope))?.name ?? t("回复目标不可用")}</p>
        <p>{t(isPrivate ? "在 Discord 私聊中直接发文字。" : "在绑定的频道里 @机器人 后提问。")}</p>
        <div className="feishu-im-inline">
          <button type="button" className="btn ghost" onClick={() => void openDiscord(bound.url)}>{t("打开聊天")}</button>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => remove(kind)}>
            {t(isPrivate ? "解除账号及频道绑定" : "解除频道绑定")}
          </button>
        </div>
      </> : !isPrivate && !status?.private ? <p>{t("请先绑定 Discord 私聊账号。")}</p>
        : pairingActive ? <>
          <p>{t(isPrivate ? "在 Discord 中打开机器人的私聊，发送这条命令。"
            : "在要绑定的频道先从 Discord 的提及菜单选中机器人，再粘贴并发送这条命令。")}</p>
          <code className="bot-im-command">{pairing.command}</code>
          <div className="feishu-im-inline">
            <button type="button" className="btn secondary" onClick={() => void copy(kind, pairing.command)}>{t(copied === kind ? "已复制" : "复制绑定命令")}</button>
            {isPrivate && <button type="button" className="btn ghost" onClick={() => void openDiscord("https://discord.com/channels/@me")}>{t("打开 Discord")}</button>}
          </div>
          <p role="status">{t("等待绑定 · 命令 10 分钟内有效")}</p>
          <button type="button" className="btn ghost" disabled={busy || !scope} onClick={() => scope && begin(kind, scope)}>{t("重新生成绑定")}</button>
        </> : <>
          {pairing && <p role="status">{t("绑定已过期，请重新生成。")}</p>}
          <label className="bot-im-field">
            {t(isPrivate ? "私聊回复 Bot" : "频道回复 Bot")}
            <select value={scope ? keyOf(scope) : ""} onChange={event => setSelected(items => ({ ...items, [kind]: event.target.value }))}>
              <option value="">{t("选择 Bot 或 Bots 群聊")}</option>
              {destinations.map(item => <option key={keyOf(item.scope)} value={keyOf(item.scope)}>{item.name}</option>)}
            </select>
          </label>
          {!destinations.length && <p>{t("请先在 Bots 设置中配置支持只读运行的 Bot 和工作目录。")}</p>}
          <button type="button" className="btn secondary" disabled={busy || !scope} onClick={() => scope && begin(kind, scope)}>
            {t(isPrivate ? "生成私聊绑定命令" : "生成频道绑定命令")}
          </button>
        </>}
    </div>;
  };

  return <section className="feishu-im-shell bot-im-channel" aria-labelledby="discord-im-title">
    <header className="feishu-im-hero">
      <div className="feishu-im-hero-left">
        <span className="bot-im-channel-logo discord" aria-hidden="true"><DiscordLogoIcon size={24} weight="fill" /></span>
        <div className="feishu-im-hero-copy">
          <div className="feishu-im-hero-title-row">
            <h3 id="discord-im-title">Discord</h3>
            {status && <span className={`feishu-im-pill ${status.health === "online" ? "is-success" : "is-neutral"}`} role="status">{t(healthLabels[status.health])}</span>}
          </div>
          <p>{status?.username ? `@${status.username}` : t("在 Discord 私聊或指定频道与 CrewVela Bot 对话。")}</p>
        </div>
      </div>
      <div className="feishu-im-hero-actions">
        {status && !status.username && !configuring && <button type="button" className="btn secondary" onClick={() => setConfiguring(true)}>{t("连接 Discord")}</button>}
        {status?.inviteUrl && <button type="button" className="btn secondary" onClick={() => void openDiscord(status.inviteUrl!)}>{t("邀请机器人加入服务器")}</button>}
        {status?.username && <button type="button" className="btn secondary" disabled={busy} onClick={() => remove(null)}>{t("断开 Discord")}</button>}
      </div>
    </header>
    {configuring && <form className="feishu-im-tile bot-im-binding" onSubmit={configure}>
      <p>{t("在 Discord 开发者后台创建应用并复制 Bot Token。")}</p>
      <button type="button" className="btn ghost" onClick={() => void openDiscord("https://discord.com/developers/applications")}>{t("打开 Discord 开发者后台")}</button>
      <label className="bot-im-field">
        Discord Bot Token
        <input type="password" autoComplete="off" maxLength={256} value={token} onChange={event => setToken(event.target.value)} required />
      </label>
      <div className="feishu-im-inline">
        <button type="submit" className="btn primary" disabled={busy || !token.trim()}>{t("验证并保存")}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => { setConfiguring(false); setToken(""); }}>{t("取消")}</button>
      </div>
    </form>}
    {status?.username && <div className="feishu-im-bento">
      {renderRoute("private")}
      {renderRoute("channel")}
    </div>}
    {error && <p className="feishu-im-error feishu-im-error-card" role="alert">{t(error)}</p>}
  </section>;
}
