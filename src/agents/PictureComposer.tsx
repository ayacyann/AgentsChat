import { useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import { ArrowCounterClockwise, CaretLeft, CaretRight, ImageSquare, MagnifyingGlassMinus, MagnifyingGlassPlus, X } from "@phosphor-icons/react";
import { isAntigravityOrchestrator, type Route } from "./engines";
import { addPictures, getPicture, imageAccept, imageIssue, imageLimits, loadPlannerImages, PictureError, withImagePrompt, type Picture } from "./pictures";
import "./pictures.css";

export type PictureDraft = { ids: string[]; caption: string };
type Preparation = { busy: true } | { error: string };

// A decode can outlive its composer or finish after a second room's decode.
// Only the resulting IDs and caption belong in the saved draft.
export function usePicturePreparation() {
  const [byRoom, setByRoom] = useState(() => new Map<string, Preparation>());
  const update = (room: string, state?: Preparation) => setByRoom(previous => {
    if (!state && !previous.has(room)) return previous;
    const next = new Map(previous);
    if (state) next.set(room, state);
    else next.delete(room);
    return next;
  });
  return { byRoom, update };
}

export type PictureProps = {
  pictureDraft?: PictureDraft;
  preparation: ReturnType<typeof usePicturePreparation>;
  onPictures: (ids?: string[]) => void;
};

function usePhoto(id: string, original: boolean) {
  const [photo, setPhoto] = useState<{ id: string; url?: string; meta?: Pick<Picture, "name" | "width" | "height"> }>();
  useEffect(() => {
    let active = true, url = "";
    getPicture(id).then(p => {
      if (!active) return;
      url = URL.createObjectURL(original ? p.file : p.preview);
      setPhoto({ id, url, meta: { name: p.name, width: p.width, height: p.height } });
    }).catch(() => { if (active) setPhoto({ id }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, original]);
  return photo?.id === id ? photo : undefined;
}

function Preview({ ids, start, close }: { ids: string[]; start: number; close: () => void }) {
  const [index, setIndex] = useState(start);
  const [zoom, setZoom] = useState(1);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const photo = usePhoto(ids[index], true);
  const move = (by: number) => {
    setIndex(i => (i + by + ids.length) % ids.length);
    setZoom(1);
  };
  const scale = (by: number) => setZoom(z => Math.max(0.5, Math.min(4, z + by)));
  useLayoutEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const view = stage.current;
    if (view) {
      view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
      view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
    }
  }, [index, zoom, photo]);
  return createPortal(
    <dialog className="photo-lightbox" aria-label="图片预览" ref={dialog}
      onCancel={e => { e.preventDefault(); close(); }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); close(); }
        else if (e.key === "ArrowLeft") move(-1);
        else if (e.key === "ArrowRight") move(1);
        else if (!e.ctrlKey && !e.metaKey && (e.key === "=" || e.key === "+")) scale(0.25);
        else if (!e.ctrlKey && !e.metaKey && e.key === "-") scale(-0.25);
        else if (e.key === "0") setZoom(1);
      }}
      onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }}
    >
      <div className="photo-top">
        <span title={photo?.meta?.name}>{photo?.meta?.name || "图片"}</span>
        {photo?.meta && <small>{photo.meta.width} × {photo.meta.height}</small>}
        <button type="button" aria-label="关闭图片预览" title="关闭 (Esc)" onClick={close}><X size={21} /></button>
      </div>
      <div ref={stage} className="photo-stage" onClick={e => {
        if (e.target === e.currentTarget || (e.target as Element).classList.contains("photo-viewport")) close();
      }}>
        <div className="photo-viewport" style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}>
          {photo?.url ? <img src={photo.url} alt={photo.meta?.name} draggable={false}
            style={{ cursor: zoom > 1 ? "zoom-out" : "zoom-in",
              width: photo.meta ? `min(100%, ${100 * photo.meta.width / photo.meta.height}cqh)` : undefined }}
            onClick={() => setZoom(zoom > 1 ? 1 : 2)} />
            : <span role="status">{photo ? "本机原图不可用" : "正在打开图片…"}</span>}
        </div>
      </div>
      <div className="photo-controls">
        {ids.length > 1 && <>
          <button type="button" aria-label="上一张" onClick={() => move(-1)}><CaretLeft /></button>
          <span aria-live="polite">{index + 1} / {ids.length}</span>
          <button type="button" aria-label="下一张" onClick={() => move(1)}><CaretRight /></button>
          <i />
        </>}
        <button type="button" aria-label="缩小图片" disabled={zoom <= .5} onClick={() => scale(-.25)}><MagnifyingGlassMinus /></button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="放大图片" disabled={zoom >= 4} onClick={() => scale(.25)}><MagnifyingGlassPlus /></button>
        <button type="button" aria-label="适应窗口" title="适应窗口" onClick={() => setZoom(1)}><ArrowCounterClockwise /></button>
      </div>
    </dialog>, document.body,
  );
}

function Thumbnail({ id, number, open }: { id: string; number: number; open: () => void }) {
  const photo = usePhoto(id, false);
  const name = photo?.meta?.name || "图片 " + number;
  return <button type="button" className="photo-thumb" aria-label={"查看图片 " + number + " " + name}
    title={photo?.meta ? name + " · " + photo.meta.width + " × " + photo.meta.height : undefined}
    onClick={open} disabled={!photo?.url}>
    {photo?.url ? <img alt={name} src={photo.url} draggable={false} />
      : <span>{photo ? "原图不可用" : "载入中…"}</span>}
  </button>;
}

export function PictureStrip({ ids, remove, locked }: {
  ids?: string[]; remove?: (id: string) => void; locked?: boolean;
}) {
  const [shown, setShown] = useState<string>();
  if (!ids?.length) return null;
  return <div className={"photo-strip" + (remove ? " editing" : "")} role="group" aria-label={remove ? "待发送图片" : "消息图片"}>
    {ids.map((id, index) => <div className="photo-item" key={id}>
      <Thumbnail id={id} number={index + 1} open={() => setShown(id)} />
      {remove && <button type="button" className="photo-remove" aria-label={"移除图片 " + (index + 1)}
        title="移除图片" disabled={locked} onClick={() => remove(id)}><X size={12} weight="bold" /></button>}
    </div>)}
    {shown && ids.includes(shown) && <Preview ids={ids} start={ids.indexOf(shown)} close={() => setShown(undefined)} />}
  </div>;
}

export function usePictureComposer({
  pictureDraft, onPictures, preparation, route, text, setText, room, locked, initial,
}: PictureProps & {
  route?: Route; text: string; setText: (text: string) => void; room: string; locked?: boolean; initial?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const state = preparation.byRoom.get(room);
  const reset = () => preparation.update(room);
  const ids = pictureDraft?.ids ?? [];
  const orchestrated = !!ids.length && !!route && isAntigravityOrchestrator(route);
  const attachmentKey = ids.join();
  const trayRef = useRef<HTMLElement>(null);
  const value = initial ? text : pictureDraft?.caption ?? text;
  const loading = state && "busy" in state;
  const disabled = locked || loading;
  const unsupported = isTauri() ? imageIssue(route) : "请使用桌面版发送图片";
  const issue = ids.length ? unsupported : "";
  const error = state && "error" in state && state.error;
  const hint = error || issue || (loading ? "正在准备图片…" :
    ids.length && route?.engine !== "antigravity" ? "发送时会将原图交给所选模型，请确认模型支持图片。" : "");
  useLayoutEffect(() => {
    const info = trayRef.current?.closest(".continuation-info");
    if (info) info.scrollTop = info.scrollHeight;
  }, [attachmentKey, hint]);
  const message = withImagePrompt(value, ids);
  const select = async (files: File[]) => {
    if (!files.length || disabled) return;
    preparation.update(room, { busy: true });
    try {
      const next = await addPictures(ids, files);
      onPictures(next);
      reset();
    } catch (e) {
      preparation.update(room, { error: e instanceof PictureError ? e.message : "图片读取失败，请检查文件和本地存储空间" });
    }
  };
  const handlers = {
    onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData.files);
      if (files.length) { e.preventDefault(); void select(files); }
    },
    onDragOver(e: DragEvent) {
      if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = disabled ? "none" : "copy"; }
    },
    onDrop(e: DragEvent) {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      void select(Array.from(e.dataTransfer.files));
    },
  };
  const button = <span className="photo-picker">
    <input type="file" hidden multiple accept={imageAccept} tabIndex={-1} ref={fileRef}
      aria-label="选择要发送的图片" disabled={disabled}
      onChange={e => { const files = Array.from(e.currentTarget.files || []); e.currentTarget.value = ""; void select(files); }} />
    <button type="button" className="photo-add" aria-label="添加图片" title={"添加图片，也可粘贴或拖入 · " + imageLimits}
      disabled={disabled || ids.length >= 4} aria-describedby={hint ? hintId : undefined}
      onClick={() => fileRef.current?.click()}><ImageSquare size={18} /><span>图片</span></button>
  </span>;
  const tray = (ids.length > 0 || loading || error) ? <section className="photo-tray" ref={trayRef}>
    <PictureStrip ids={ids} locked={disabled} remove={id => {
      const next = ids.filter(other => id !== other);
      onPictures(next.length ? next : undefined);
      reset();
    }} />
    {hint && <span id={hintId} role={error || issue ? "alert" : "status"}>
      {hint}
      {error && <button type="button" aria-label="关闭图片提示" onClick={reset}><X size={13} /></button>}
    </span>}
  </section> : null;
  // An invalid paste/drop must not turn Enter into a partial or text-only send.
  return { button, tray, handlers, value, update: setText, ids, message, allowPlanner: () => orchestrated && loadPlannerImages(),
    canRestore: !disabled && !ids.length && !value,
    disabled: !!(disabled || error || issue || !message), clear: () => {
    setText("");
    if (ids.length) onPictures(undefined);
    reset();
  } };
}
