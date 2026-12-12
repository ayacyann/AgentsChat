import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { invoke } from "@tauri-apps/api/core";
import { sameSessionSnapshot, sessionSnapshotRevision } from "../sessionSnapshot";
import type {
  LaunchPreset,
  Project,
  ProviderConfig,
  SessionRecord,
} from "../types";

export interface UseSessionDataOptions {
  uiPreview: boolean;
  setProviders: Dispatch<SetStateAction<ProviderConfig[]>>;
  setKeyStates: Dispatch<SetStateAction<Record<string, boolean>>>;
  setSessions: Dispatch<SetStateAction<SessionRecord[]>>;
  setArchivedSessions: Dispatch<SetStateAction<SessionRecord[]>>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setPresets: Dispatch<SetStateAction<LaunchPreset[]>>;
}

export interface UseSessionDataResult {
  sessionsReady: boolean;
  applySessionSnapshot: (records: SessionRecord[], version?: number) => boolean;
  refreshProviders: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshPresets: () => Promise<void>;
}

/** providers/会话/项目/预设的加载与 400ms 轮询快照。由 App.tsx 搬移而来。 */
export function useSessionData({
  uiPreview,
  setProviders,
  setKeyStates,
  setSessions,
  setArchivedSessions,
  setProjects,
  setPresets,
}: UseSessionDataOptions): UseSessionDataResult {
  const [sessionsReady, setSessionsReady] = useState(uiPreview);
  const requests = useRef({ providers: 0, sessions: 0, archivedSessions: 0, projects: 0, presets: 0 });
  // PTY (30 ms) and sidebar (400 ms) receive the same monotonic backend version.
  // Either can finish first. Only skip a copy we still have after local edits.
  const accepted = useRef({ version: 0, revision: -1 });
  const applySessionSnapshot = useCallback((records: SessionRecord[], version?: number) => {
    const current = accepted.current;
    const revision = sessionSnapshotRevision();
    if (version !== undefined && version < current.version) return false;
    if (version === current.version && revision === current.revision) return true;
    accepted.current = { version: version ?? current.version, revision: version === undefined ? -1 : revision };
    setSessions(records);
    setSessionsReady(true);
    return true;
  }, [setSessions]);
  useEffect(() => () => {
    for (const key of Object.keys(requests.current) as (keyof typeof requests.current)[]) ++requests.current[key];
  }, []);

  const refreshProviders = useCallback(async () => { setProviders([]); setKeyStates({}); }, [setProviders, setKeyStates]);

  const refreshSessions = useCallback(async () => {
    const request = ++requests.current.sessions;
    const revision = sessionSnapshotRevision();
    const previous = accepted.current;
    const archivedRequest = ++requests.current.archivedSessions;
    try {
      const [active, archived] = await Promise.all([
        invoke<SessionRecord[]>("list_sessions"),
        invoke<SessionRecord[]>("list_archived_sessions"),
      ]);
      if (request === requests.current.sessions && revision === sessionSnapshotRevision() && previous === accepted.current) {
        applySessionSnapshot(active);
      }
      if (archivedRequest === requests.current.archivedSessions) setArchivedSessions(archived);
    } catch (e) {
      console.error("加载会话失败:", e);
    }
  }, [applySessionSnapshot, setArchivedSessions]);

  const refreshProjects = useCallback(async () => {
    const request = ++requests.current.projects;
    try {
      const projects = await invoke<Project[]>("list_projects");
      if (request === requests.current.projects) setProjects(projects);
    } catch (e) {
      console.error("加载项目失败:", e);
    }
  }, [setProjects]);

  const refreshPresets = useCallback(async () => {
    const request = ++requests.current.presets;
    try {
      const presets = await invoke<LaunchPreset[]>("list_launch_presets");
      if (request === requests.current.presets) setPresets(presets);
    } catch (e) {
      console.error("加载预设失败:", e);
    }
  }, [setPresets]);

  useEffect(() => {
    if (uiPreview) return;
    void refreshProviders();
    void refreshSessions();
    void refreshProjects();
    void refreshPresets();
  }, [
    refreshPresets,
    refreshProjects,
    refreshProviders,
    refreshSessions,
    uiPreview,
  ]);

  useEffect(() => {
    if (uiPreview) return;
    let disposed = false;
    let timer: number | undefined;

    const pollSessions = async () => {
      const request = ++requests.current.sessions;
      const revision = sessionSnapshotRevision();
      const previous = accepted.current;
      const requestedVersion = previous.revision === revision ? previous.version : 0;
      try {
        const snapshot = await invoke<SessionRecord[] | { version: number; sessions: SessionRecord[] | null }>(
          "session_snapshot", { knownVersion: requestedVersion },
        );
        if (disposed) return;

        if (request === requests.current.sessions && revision === sessionSnapshotRevision()) {
          if (Array.isArray(snapshot)) {
            if (previous !== accepted.current) return;
            setSessions((current) => sameSessionSnapshot(current, snapshot) ? current : snapshot);
            setSessionsReady(true);
          } else if (snapshot.sessions !== null) {
            applySessionSnapshot(snapshot.sessions, snapshot.version);
          } else if (!requestedVersion || snapshot.version !== requestedVersion) {
            throw new Error("会话快照尚未同步");
          }
        }
      } catch (error) {
        if (previous === accepted.current) accepted.current.revision = -1;
        if (!disposed) console.error("刷新会话快照失败:", error);
      } finally {
        if (!disposed) {
          timer = window.setTimeout(pollSessions, 400);
        }
      }
    };

    void pollSessions();

    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [
    applySessionSnapshot,
    setSessions,
    uiPreview,
  ]);

  return {
    sessionsReady,
    applySessionSnapshot,
    refreshProviders,
    refreshSessions,
    refreshProjects,
    refreshPresets,
  };
}
