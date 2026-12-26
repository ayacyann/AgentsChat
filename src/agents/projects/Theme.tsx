import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { Check, Palette, X, Sun, Moon, Desktop } from "@phosphor-icons/react";
import { families, familyIds, type Family } from "../catalog";
import {
  labels,
  clientIds,
  portraitFamily,
  type Route,
  type Client,
} from "../engines";
import { DEFAULT_USER_NAME, normalizeUserName, readStorage } from "./schema";
import { clientIcons } from "../clientIcons";
import { Portrait } from "../Portrait";
import appIcon from "../../../src-tauri/agentschat-icons/128x128.png";

const familyColors: Record<Family, [string, string, string]> = {
  deepseek: ["深海蓝", "#4692fa", "#44c5cd"],
  gpt: ["白昼薄荷", "#3ca58d", "#98a98a"],
  claude: ["杏子橙", "#de805d", "#ddad63"],
  gemini: ["星云紫", "#8d8bf7", "#d494e6"],
  qwen: ["鸢尾紫", "#8669eb", "#ba8bea"],
  glm: ["松石绿", "#439e8d", "#89b594"],
  kimi: ["月光蓝", "#7094e2", "#92aed4"],
  minimax: ["玫瑰红", "#e76787", "#fc9877"],
  grok: ["云母灰", "#8995aa", "#b1a0bc"],
  doubao: ["晴空青", "#3caec9", "#9186f5"],
  ernie: ["海棠红", "#dc6a7c", "#ac84ce"],
  mistral: ["琥珀金", "#d89337", "#f1734d"],
  hunyuan: ["碧空蓝", "#368fdf", "#32ae93"],
  llama: ["靛青", "#5181f3", "#7f70c8"],
  gemma: ["粉晶", "#ce79c4", "#8488db"],
  perplexity: ["湖蓝", "#31a8b1", "#7fae94"],
};
const agentColors: Record<Client, [string, string]> = {
  codex: ["#7499ef", "#8c88d8"],
  antigravity: ["#7980ed", "#db8cb8"],
  zcode: ["#44aa93", "#9cb678"],
  workbuddy: ["#4b98f7", "#4cbdad"],
  dsh: ["#438def", "#48c3d7"],
  claude: ["#da805f", "#ddae77"],
  kimi: ["#6287ea", "#8fbadc"],
  minimax: ["#eb6b7d", "#dda26d"],
  qwen: ["#8669e9", "#c687e1"],
  gemini: ["#9680ef", "#6aa7ef"],
  grok: ["#95a1af", "#aaa5c4"],
  trae: ["#49ad80", "#81b390"],
  vibe: ["#df9039", "#e76d52"],
  opencode: ["#9395ae", "#899b92"],
  pi: ["#d78a4e", "#a48ac6"],
  copilot: ["#8273d9", "#61b9c6"],
  qoder: ["#4dab83", "#9ca565"],
  zulu: ["#5e87f2", "#a876ed"],
  cursor: ["#a49281", "#85a295"],
  kiro: ["#9760e0", "#c879e7"],
  perplexity: ["#389ea8", "#62b695"],
};
export type Theme = {
  mode: "dark" | "light" | "system";
  tone: string;
  special: string;
};
const themeKey = "agentschat.theme.1";
export const defaultTheme: Theme = {
  mode: "light",
  tone: "claude",
  special: "#d97757",
};
export function loadTheme() {
  const stored = readStorage<Theme>(themeKey, defaultTheme);
  if (
    !["dark", "light", "system"].includes(stored?.mode) ||
    typeof stored.tone !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(stored.special)
  )
    return defaultTheme;
  return stored;
}
export function storeTheme(t: Theme) {
  try {
    localStorage.setItem(themeKey, JSON.stringify(t));
    return true;
  } catch {
    return false;
  }
}
export function ModeSwitch({
  current,
  light,
  update,
}: {
  current: Theme;
  light: boolean;
  update: (t: Theme) => void;
}) {
  const title = light ? "切换到深色" : "切换到浅色";
  const [saved, status] = useState(true);
  return (
    <button
      className="theme-swap"
      title={saved ? title : "存储已满，切换仅本次生效"}
      aria-label={title}
      onClick={() => {
        const next: Theme = { ...current, mode: light ? "dark" : "light" };
        status(storeTheme(next));
        update(next);
      }}
    >
      {light ? <Moon size={18} /> : <Sun size={18} />}
    </button>
  );
}
export function routeColors(r?: Route): [string, string] {
  const f = portraitFamily(r);
  if (f) {
    const [, a, b] = familyColors[f];
    return [a, b];
  }
  if (r && r.engine !== "direct" && agentColors[r.engine])
    return agentColors[r.engine];
  if (r) {
    let x = 91;
    for (const ch of r.model) x = (x * 31 + ch.charCodeAt(0)) % 360;
    return ["hsl(" + x + " 52% 56%)", "hsl(" + ((x + 44) % 360) + " 55% 58%)"];
  }
  return ["#9287ed", "#cf8be3"];
}
export const mark = (r?: Route) =>
  ({ "--member": routeColors(r)[0] }) as CSSProperties;
export function usePalette(t: Theme, r?: Route) {
  const query = "(prefers-color-scheme: light)";
  const [light, setLight] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const q = matchMedia(query);
    const listen = () => setLight(q.matches);
    q.addEventListener("change", listen);
    return () => q.removeEventListener("change", listen);
  }, []);
  const f = familyColors[t.tone as Family];
  const c = t.tone.startsWith("client:")
    ? agentColors[t.tone.slice(7) as Client]
    : null;
  const colors =
    t.tone === "custom"
      ? [t.special, t.special]
      : c ||
        (f ? [f[1], f[2]] : routeColors(t.tone === "follow" ? r : undefined));
  return {
    "data-palette":
      t.tone === "follow" ? portraitFamily(r) || "default" : t.tone,
    "data-mode": t.mode === "system" ? (light ? "light" : "dark") : t.mode,
    style: { "--tone": colors[0], "--tone2": colors[1] } as CSSProperties,
  };
}
export function Sheet({
  title,
  hint,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: string;
  hint?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const d = ref.current!;
    d.showModal();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      if (d.open) d.close();
      previousFocus.current?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={"studio-sheet" + (wide ? " wide" : "")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="sheet-title">
        <div>
          <h2>{title}</h2>
          {hint && <small>{hint}</small>}
        </div>
        <button aria-label="关闭窗口" onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      <div className="sheet-content">{children}</div>
      {footer && <div className="sheet-actions">{footer}</div>}
    </dialog>
  );
}
export function ThemePicker({
  current,
  update,
  close,
  userAvatar,
  userName,
  updateUserAvatar,
  updateUserName,
}: {
  current: Theme;
  update: (theme: Theme) => void;
  close: () => void;
  userAvatar?: string;
  userName?: string;
  updateUserAvatar: (avatar: string) => void;
  updateUserName: (name: string) => void;
}) {
  const [before] = useState(current);
  const [failed, fail] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const [nameDraft, setNameDraft] = useState(() => normalizeUserName(userName));
  useEffect(() => setNameDraft(normalizeUserName(userName)), [userName]);
  const set = (patch: Partial<Theme>) => update({ ...current, ...patch });
  const cancel = () => {
    update(before);
    close();
  };
  function paint(
    key: string,
    title: string,
    colors: string[],
    icon: ReactNode,
  ) {
    return (
      <button
        key={key}
        data-swatch={key}
        aria-pressed={current.tone === key}
        onClick={() => set({ tone: key })}
        className="paint-item"
        style={{ "--paint": colors[0], "--wash": colors[1] } as CSSProperties}
      >
        {icon}
        <span>{title}</span>
        {current.tone === key && <Check size={16} weight="bold" />}
      </button>
    );
  }
  return (
    <Sheet
      title="外观与配色"
      onClose={cancel}
      hint="每种配色都可切换深浅。选择「跟随主控」时，主题色会随当前模型变化。"
      footer={
        <>
          {failed && <small role="alert">本机存储已满，无法保存</small>}
          <button className="reset-theme" onClick={() => update(defaultTheme)}>
            恢复默认
          </button>
          <button onClick={cancel}>取消</button>
          <button
            className="strong"
            onClick={() => {
              if (storeTheme(current)) close();
              else fail(true);
            }}
          >
            保存主题
          </button>
        </>
      }
    >
      <div className="segments sticky-tabs" aria-label="明暗模式">
        {(
          [
            ["dark", "深色", Moon],
            ["light", "浅色", Sun],
            ["system", "跟随系统", Desktop],
          ] as const
        ).map(([mode, name, Icon]) => (
          <button
            key={mode}
            aria-pressed={current.mode === mode}
            onClick={() => set({ mode })}
          >
            <Icon />
            {name}
          </button>
        ))}
      </div>
      <div className="appearance-top">
        <div className="user-avatar-column">
          <h3>用户头像</h3>
          <div className="user-avatar-setting">
        <img
          className="user-avatar-preview"
          src={userAvatar || appIcon}
          alt="用户头像预览"
          draggable={false}
        />
        <div>
          <input
            className="user-name-input"
            aria-label="用户名称"
            value={nameDraft}
            maxLength={40}
            placeholder={DEFAULT_USER_NAME}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => updateUserName(normalizeUserName(nameDraft))}
          />
          <small className="user-name-hint">
            <span>对话中显示在右侧</span>
            <span>默认使用 AgentsChat 应用图标</span>
          </small>
          <div className="user-avatar-actions">
            <label className="soft user-avatar-upload">
              选择图片
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="选择用户头像"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (!file) return;
                  if (file.size > 1_500_000) {
                    setAvatarError("图片不能超过 1.5 MB");
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string") {
                      setAvatarError("");
                      updateUserAvatar(reader.result);
                    }
                  };
                  reader.onerror = () => setAvatarError("图片读取失败，请重新选择");
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            <button
              className="text-action"
              type="button"
              onClick={() => {
                setAvatarError("");
                updateUserAvatar("");
              }}
            >
              恢复应用图标
            </button>
          </div>
          {avatarError && <small role="alert">{avatarError}</small>}
        </div>
          </div>
        </div>
        <div className="primary-paint-column">
          <div className="paint-grid primary-paint-grid">
        {paint(
          "follow",
          "跟随主控",
          ["#468de6", "#83c9ad"],
          <Palette size={20} />,
        )}
        {paint("original", "薰衣草", ["#9287ed", "#cf8be3"], null)}
        <label
          data-swatch="custom"
          className="paint-item"
          aria-pressed={current.tone === "custom"}
          style={
            {
              "--paint": current.special,
              "--wash": current.special,
            } as CSSProperties
          }
        >
          <input
            type="color"
            value={current.special}
            aria-label="自选强调色"
            onClick={() => set({ tone: "custom" })}
            onChange={(e) => set({ tone: "custom", special: e.target.value })}
          />
          自选颜色
        </label>
          </div>
        </div>
      </div>
      <h3>模型家族</h3>
      <div className="paint-grid">
        {familyIds.map((f) =>
          paint(
            f,
            f === "claude" ? "Claude · 默认" : families[f].name,
            familyColors[f].slice(1),
            <Portrait route={{ family: f, model: f }} size={24} />,
          ),
        )}
      </div>
      <h3>执行 Agent</h3>
      <div className="paint-grid">
        {clientIds.map((e) =>
          paint(
            "client:" + e,
            labels[e],
            agentColors[e],
            <img
              alt=""
              width="19"
              height="19"
              decoding="sync"
              src={clientIcons[e]}
            />,
          ),
        )}
      </div>
    </Sheet>
  );
}
