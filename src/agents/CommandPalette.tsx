import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlass, ChatCircle, FolderOpen, Lightning, X } from "@phosphor-icons/react";
import "./command-palette.css";

export type CommandItem = {
  id: string;
  group: "动作" | "项目" | "会话";
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
};

export function CommandPalette({
  items,
  onClose,
}: {
  items: CommandItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 40);
    const terms = q.split(/\s+/);
    return items
      .filter((item) => {
        const hay = `${item.title} ${item.subtitle ?? ""} ${item.keywords ?? ""} ${item.group}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 40);
  }, [items, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${cursor}"]`);
    active?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const execute = (item?: CommandItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="command-palette"
      aria-label="快速跳转与命令"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="palette-panel">
        <div className="palette-search">
          <MagnifyingGlass size={16} aria-hidden="true" />
          <input
            autoFocus
            type="text"
            value={query}
            placeholder="搜索会话、项目或快捷操作…"
            aria-label="搜索会话、项目或快捷操作"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(Math.max(filtered.length - 1, 0), c + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(filtered[cursor]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          {query && (
            <button type="button" className="palette-clear" aria-label="清空搜索" onClick={() => setQuery("")}>
              <X size={14} />
            </button>
          )}
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <div className="palette-empty">未找到匹配项</div>
          ) : (
            filtered.map((item, idx) => {
              const Icon =
                item.group === "项目" ? FolderOpen : item.group === "会话" ? ChatCircle : Lightning;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  data-idx={idx}
                  aria-selected={idx === cursor}
                  className={idx === cursor ? "palette-item active" : "palette-item"}
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => execute(item)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className="palette-item-text">
                    <b>{item.title}</b>
                    {item.subtitle && <small>{item.subtitle}</small>}
                  </span>
                  <span className="palette-item-meta">
                    {item.shortcut && <kbd>{item.shortcut}</kbd>}
                    <em>{item.group}</em>
                  </span>
                </button>
              );
            })
          )}
        </div>
        <div className="palette-footer">
          <span><kbd>↑↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 执行</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </div>
    </dialog>
  );
}
