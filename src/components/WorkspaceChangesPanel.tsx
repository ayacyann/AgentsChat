import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GitStatusSnapshot } from "../types";
import { useTranslation } from "../useInterfaceLanguage";
import { GitDiffLines } from "./GitDiffLines";
import { DeferredRows } from "./ui/DeferredRows";

type ChangeArea = "staged" | "unstaged" | "untracked";
const areaLabels: Record<ChangeArea, string> = { staged: "已暂存", unstaged: "未暂存", untracked: "未跟踪" };
const changeKey = (path: string, area: ChangeArea) => JSON.stringify([path, area]);

function WorkingTreeChanges({ root, active }: { root: string; active: boolean }) {
  const t = useTranslation();
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<GitStatusSnapshot | null>(null);
  const [statusError, setStatusError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [selection, setSelection] = useState("");
  const [preview, setPreview] = useState<{ key: string; text?: string; error?: string }>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    setRefreshing(true);
    void invoke<GitStatusSnapshot>("git_status", { cwd: root })
      .then(value => { if (current) { setStatus(value); setStatusError(""); } })
      .catch(reason => { if (current) { setStatus(null); setStatusError(String(reason)); } })
      .finally(() => { if (current) setRefreshing(false); });
    return () => { current = false; };
  }, [root, active, revision]);

  const changes = useMemo(() => (status?.entries ?? []).flatMap(entry => {
    const areas: ChangeArea[] = [];
    if (entry.untracked) areas.push("untracked");
    else {
      if (entry.staged) areas.push("staged");
      if (entry.unstaged || entry.conflicted) areas.push("unstaged");
    }
    return areas.map(area => ({ area, path: entry.path, key: changeKey(entry.path, area) }));
  }), [status]);
  const selected = changes.find(change => change.key === selection) ?? changes[0];
  const path = selected?.path, area = selected?.area;
  const previewKey = JSON.stringify([path, area, revision]);
  useEffect(() => {
    if (!active || !path || !area) return;
    let current = true;
    void invoke<string>("git_diff", { cwd: root, path, area, base: null })
      .then(text => { if (current) setPreview({ key: previewKey, text }); })
      .catch(reason => { if (current) setPreview({ key: previewKey, error: String(reason) }); });
    return () => { current = false; };
  }, [active, root, path, area, previewKey]);

  const result = preview?.key === previewKey ? preview : undefined;
  return <div className="workspace-diff">
    <div className="workspace-diff-toolbar">
      <h2 className="workspace-commit">{t("工作区改动")}</h2>
      <button type="button" className="btn secondary" aria-busy={refreshing || undefined}
        disabled={refreshing} onClick={() => setRevision(value => value + 1)}>{t("刷新")}</button>
    </div>
    {statusError ? <p role="alert">{statusError}</p> : !status ? <p role="status">{t("正在读取工作区改动…")}</p> : !selected
      ? <p>{t("工作区没有未提交的改动")}</p>
      : <>
        <div className="workspace-changed-files">
          <DeferredRows items={changes} batchSize={24} estimatedHeight={32} scrollParent=".workspace-changed-files"
            reveal={change => selected.key === change.key}>
            {change => <button type="button" key={change.key}
              aria-pressed={selected.key === change.key} onClick={() => setSelection(change.key)}>
              {change.path} <small>{t(areaLabels[change.area])}</small>
            </button>}
          </DeferredRows>
        </div>
        {result?.error ? <p role="alert">{result.error}</p> : !result ? <p role="status">{t("正在读取 Diff…")}</p>
          : result.text ? <pre key={previewKey}><code><GitDiffLines workspace text={result.text} /></code></pre>
            : <p>{t("此文件没有可显示的差异")}</p>}
      </>}
  </div>;
}

export function WorkspaceChangesPanel({ root, active }: {
  root: string | null;
  active: boolean;
}) {
  const t = useTranslation();
  return root ? <WorkingTreeChanges key={root} root={root} active={active} /> : <p>{t("请先打开一个工作区")}</p>;
}
