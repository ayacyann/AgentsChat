import { useTranslation } from "../useInterfaceLanguage";
import { useLayoutEffect, useRef, useState } from "react";
import { Check, Palette } from "@phosphor-icons/react";
import "../styles/settings-creative-modes.css";

export interface SettingsStyleOption<T extends string> {
  id: T;
  label: string;
}

interface Props<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<SettingsStyleOption<T>>;
  onChange: (next: T) => void;
  onOpenAppearanceSettings?: () => void;
}

/** The trigger can wrap to the left edge in compact settings headers. */
export function useSettingsStyleMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const menu = root?.querySelector<HTMLElement>('[role="menu"]');
    if (!open || !root || !menu) return;
    const trigger = root.querySelector("button");
    const scroller = root.closest(".settings-content");
    const place = () => {
      const frame = scroller?.getBoundingClientRect();
      const left = (frame?.left ?? 0) + 8;
      const right = (frame?.right ?? window.innerWidth) - 8;
      const anchor = root.getBoundingClientRect();
      const start = anchor.right - menu.offsetWidth;
      const x = start < left ? Math.min(anchor.left, right - menu.offsetWidth) : start;
      menu.style.left = `${Math.max(left, x) - anchor.left}px`;
      menu.style.right = "auto";
      const above = anchor.top - (frame?.top ?? 0) - 12;
      const below = (frame?.bottom ?? window.innerHeight) - anchor.bottom - 12;
      const flip = menu.scrollHeight > below && above > below;
      menu.style.top = flip ? "auto" : "calc(100% + 6px)";
      menu.style.bottom = flip ? "calc(100% + 6px)" : "auto";
      menu.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger?.focus({ preventScroll: true });
      } else if (event.target instanceof Node && root.contains(event.target)
        && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
        if (!items.length) return;
        event.preventDefault();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : event.key === "ArrowDown" ? (index + 1) % items.length
          : (index <= 0 ? items.length : index) - 1;
        items[next].focus();
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    if (scroller) observer.observe(scroller);
    scroller?.addEventListener("scroll", place, { passive: true });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      observer.disconnect();
      scroller?.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);
  return { rootRef, open, setOpen };
}

export function SettingsStyleMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  onOpenAppearanceSettings,
}: Props<T>) {
  const t = useTranslation();
  const { rootRef, open, setOpen } = useSettingsStyleMenu();

  const current = options.find((item) => item.id === value) ?? options[0];

  return (
    <div className="cv-style-menu" ref={rootRef}>
      <button
        type="button"
        className={`cv-style-trigger${open ? " open" : ""}${value !== "classic" ? " is-creative" : ""}`}
        aria-label={t("切换{layout}（当前：{current}）", { layout: t(label), current: t(current?.label ?? "") })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("{layout}：{current}", { layout: t(label), current: t(current?.label ?? "") })}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Palette size={13} aria-hidden="true" />
        <span>{t("模式")}</span>
      </button>

      {open && (
        <div className="cv-style-popover" role="menu" data-settings-style-menu="" aria-label={t(label)}>
          <div className="cv-style-popover-title">{t(label)}</div>
          {options.map((option) => {
            const selected = option.id === value;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`cv-style-option${selected ? " selected" : ""}`}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
              >
                <span>{t(option.label)}</span>
                {selected && <Check size={13} weight="bold" aria-hidden="true" />}
              </button>
            );
          })}
          {onOpenAppearanceSettings && (
            <button
              type="button"
              className="cv-style-more"
              onClick={() => {
                setOpen(false);
                onOpenAppearanceSettings();
              }}
            >
              {t("前往外观设置")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
