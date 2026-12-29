import type { Route } from "./engines.ts";
import type { Thread } from "./sessions.ts";

// Keep full-resolution files and previews out of localStorage, job snapshots,
// model text and receipt logs. IDs are SHA-256 over exactly the bytes we send.
export const imageAccept = "image/png,image/jpeg,image/webp";
export const imageLimits = "最多 4 张 PNG、JPEG 或 WebP，单张 5 MB，合计 12 MB";
export const imageOnlyText = "请查看并分析所附图片。";
const MB = 1024 * 1024;
const missing = "找不到本机原图，请移除后重新添加。未发送消息";
export type Picture = { id: string; name: string; width: number; height: number; file: Blob; preview: Blob };
export type ImageUpload = { id: string; mime: string; data: string; allowPlanner?: true };
export class PictureError extends Error {}

const plannerImagesKey = "agentschat.antigravity.imagePlanner.1";
export function loadPlannerImages() {
  try {
    const value = localStorage.getItem(plannerImagesKey);
    return value === null || value === "true";
  } catch {
    // Do not guess a previously saved preference if storage is unavailable.
    return false;
  }
}

export function savePlannerImages(enabled: boolean) {
  localStorage.setItem(plannerImagesKey, JSON.stringify(enabled));
}

export function imageIssue(route?: Pick<Route, "engine" | "auth">) {
  if (!route) return "请先选择可以接收图片的模型";
  if (["direct", "codex", "claude"].includes(route.engine) ||
      (route.engine === "antigravity" && route.auth === "client")) return "";
  return "当前通道无法传图，请切换到支持图片的主控，或移除图片后发送";
}

export function checkPictures(files: Pick<Blob, "type" | "size">[]) {
  if (files.length > 4 || files.some(f => f.size > 5 * MB) ||
      files.reduce((sum, f) => sum + f.size, 0) > 12 * MB)
    throw new PictureError(imageLimits);
  if (files.some(f => !f.size || !imageAccept.split(",").includes(f.type)))
    throw new PictureError("仅支持有效的 PNG、JPEG 和 WebP 图片");
}

export function withImagePrompt(text: string, ids?: readonly string[]) {
  return text.trim() || (ids?.length ? imageOnlyText : "");
}

let opened: Promise<IDBDatabase> | undefined;
function database() {
  if (!opened) {
    opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("agentschat.pictures", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files", { keyPath: "id" });
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opened = undefined; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(() => {
      opened = undefined;
      throw new PictureError("无法打开本机图片库，请检查本地存储权限");
    });
  }
  return opened;
}

async function write(update: (store: IDBObjectStore) => void) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new PictureError("无法保存图片，请检查本机存储空间"));
    update(tx.objectStore("files"));
  });
}

export async function getPicture(id: string): Promise<Picture> {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new PictureError(missing);
  const db = await database();
  return new Promise<Picture>((resolve, reject) => {
    const request = db.transaction("files").objectStore("files").get(id);
    request.onsuccess = () => request.result?.file instanceof Blob
      ? resolve(request.result) : reject(new PictureError(missing));
    request.onerror = () => reject(new PictureError(missing));
  });
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

async function prepare(input: File): Promise<Picture> {
  // Copy a selected file before persisting it. A File from the picker may
  // become unreadable after the source is moved or removed.
  const bytes = await input.arrayBuffer();
  // The picker may infer a MIME type from the extension. Do not accept a
  // renamed file that Chromium would sniff but the host would reject later.
  const head = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12));
  const magic = String.fromCharCode(...head);
  const type = magic.startsWith("\x89PNG\r\n\x1a\n") ? "image/png"
    : magic.startsWith("\xff\xd8\xff") ? "image/jpeg"
    : magic.startsWith("RIFF") && magic.endsWith("WEBP") ? "image/webp" : "";
  if (type !== input.type) throw new PictureError("图片格式与文件类型不符，请重新选择 PNG、JPEG 或 WebP");
  const file = new Blob([bytes], { type: input.type });
  const id = await digest(bytes);
  const bitmap = await createImageBitmap(file).catch(() => { throw new PictureError("图片无法解码，请检查文件格式"); });
  try {
    const { width, height } = bitmap;
    if (width > 8192 || height > 8192 || width * height > 16_000_000)
      throw new PictureError("图片尺寸过大，单边不能超过 8192 像素，最多 1600 万像素");
    const scale = Math.min(1, 360 / width, 260 / height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const preview = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new PictureError("无法生成图片预览")), "image/webp", 0.9));
    return { id, file, width, height, preview, name: input.name.slice(0, 160) || "图片" };
  } finally {
    bitmap.close();
  }
}

export async function addPictures(ids: string[], files: File[]) {
  if (ids.length + files.length > 4) throw new PictureError(imageLimits);
  checkPictures(files);
  const prior = await Promise.all(ids.map(getPicture));
  checkPictures([...prior.map(p => p.file), ...files]);
  const additions: Picture[] = [];
  for (const file of files) {
    const p = await prepare(file);
    if (!ids.includes(p.id) && !additions.some(other => other.id === p.id)) additions.push(p);
  }
  if (!additions.length) throw new PictureError("所选图片已添加");
  await write(store => { for (const p of additions) store.put(p); });
  return [...ids, ...additions.map(p => p.id)];
}

// Call only on a new, explicit send. An unavailable attachment never degrades
// into a text-only request, including after restoring a pending message.
export async function imageArgs(ids: string[] | undefined, route?: Pick<Route, "engine" | "auth">, allowPlanner = false) {
  if (!ids?.length) return {};
  const issue = imageIssue(route);
  if (issue) throw new PictureError(issue);
  if (ids.length > 4) throw new PictureError(imageLimits);
  const rows = await Promise.all(ids.map(getPicture));
  checkPictures(rows.map(p => p.file));
  const images: ImageUpload[] = [];
  for (const { id, file } of rows) {
    const bytes = await file.arrayBuffer().catch(() => { throw new PictureError(missing); });
    if (await digest(bytes) !== id) throw new PictureError(missing);
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(new PictureError(missing));
      reader.readAsDataURL(file);
    });
    images.push({ id, mime: file.type, data });
  }
  // A queued item can lose permission before dispatch, but never gain it retroactively.
  if (allowPlanner === true && route?.engine === "antigravity" && route.auth === "client" && loadPlannerImages())
    for (const image of images) image.allowPlanner = true;
  return { images };
}

// Only release a file after the updated rooms have been saved. Other rooms,
// restored history and pending messages may reference the very same bytes.
export function pictureReferences(rooms: Thread[]) {
  const refs = new Set<string>();
  const collect = (ids?: string[]) => ids?.forEach(id => refs.add(id));
  for (const room of rooms) {
    collect(room.pictureDraft?.ids);
    for (const row of room.rows) collect(row.imageIds);
    for (const job of [room.job, ...(room.jobHistory || [])])
      for (const turn of job?.view.conversation || []) collect(turn.imageIds);
  }
  return refs;
}

export async function releasePictures(ids: string[], roomsKey: string, roomIds: string[]) {
  if (!ids.length) return;
  const queue = roomIds.map(id => "agentschat.pending-project-messages." + id);
  await write(store => {
    const contents = [roomsKey, ...queue].map(key => localStorage.getItem(key) || "");
    if (!contents[0]) return;
    for (const id of ids) if (!contents.some(value => value.includes(id))) store.delete(id);
  });
}
