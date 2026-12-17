import { invoke } from "@tauri-apps/api/core";
import { deliverDesktopNotice, type DesktopNotice } from "./notificationCenter";
import { loadNotificationSettings } from "./notificationSettings";

// Independent of bots_tick: a slow feed must not delay other scheduled Bots.
export function startResetRadar() {
  let pending = false;
  let disposed = false;
  let timer: number;
  const check = async () => {
    if (pending) return;
    window.clearTimeout(timer);
    pending = true;
    try {
      const result = await invoke<{ changed: boolean; notices: DesktopNotice[] }>("check_bot_reset_radar");
      if (result.changed) window.dispatchEvent(new Event("crewvela:radar-updated"));
      if (!result.notices.length || (loadNotificationSettings().suppressWhenFocused && document.hasFocus())) return;
      // The legacy Codex quota category is hidden in notification history.
      for (const notice of result.notices) await deliverDesktopNotice({ ...notice, category: "general" });
    } catch (error) {
      console.error("重置雷达同步失败", error);
    } finally {
      pending = false;
      if (!disposed) timer = window.setTimeout(check, 60_000);
    }
  };
  timer = window.setTimeout(check, 1_000);
  window.addEventListener("crewvela:radar-configured", check);
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    window.removeEventListener("crewvela:radar-configured", check);
  };
}
