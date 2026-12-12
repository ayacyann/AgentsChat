import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

export async function copyToClipboard(text: string): Promise<boolean> {
  if (isTauri()) {
    try {
      await writeText(text);
      return true;
    } catch {
      // The webview clipboard can still be available without plugin access.
    }
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Older webviews may only support copying a selected range.
    }
  }
  const previous = document.activeElement;
  const area = document.createElement("textarea");
  try {
    area.value = text;
    area.readOnly = true;
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(area);
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  }
}

export function useClipboardCopy() {
  const [feedback, setFeedback] = useState<{ key: string; phase: "pending" | "copied" | "failed" }>();
  const sequence = useRef(0);
  const timer = useRef<number>();
  useEffect(() => () => {
    ++sequence.current;
    window.clearTimeout(timer.current);
  }, []);
  const copy = async (text: string, key = "text") => {
    const request = ++sequence.current;
    window.clearTimeout(timer.current);
    setFeedback({ key, phase: "pending" });
    const ok = await copyToClipboard(text);
    if (sequence.current !== request) return;
    setFeedback({ key, phase: ok ? "copied" : "failed" });
    timer.current = window.setTimeout(() => setFeedback(undefined), ok ? 1600 : 3000);
  };
  return {
    copy,
    pending: feedback?.phase === "pending" ? feedback.key : undefined,
    copied: feedback?.phase === "copied" ? feedback.key : undefined,
    failed: feedback?.phase === "failed" ? feedback.key : undefined,
  };
}
