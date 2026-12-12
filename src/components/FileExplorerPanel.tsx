import { rememberProjectFile } from "../projectQuickOpen";
import { createLocalSearch } from "../localSearch";
import { DeferredInline, DeferredRows } from "./ui/DeferredRows";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import "../styles/file-explorer-editing.css";
import "../styles/file-types.css";
import { EmptyState } from "./ui/EmptyState";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { FileIcon } from "@phosphor-icons/react/dist/csr/File";
import { FileImageIcon } from "@phosphor-icons/react/dist/csr/FileImage";
import { FileVideoIcon } from "@phosphor-icons/react/dist/csr/FileVideo";
import { FileAudioIcon } from "@phosphor-icons/react/dist/csr/FileAudio";
import { TableIcon } from "@phosphor-icons/react/dist/csr/Table";
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/csr/FloppyDisk";
import { FolderIcon } from "@phosphor-icons/react/dist/csr/Folder";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { GearIcon } from "@phosphor-icons/react/dist/csr/Gear";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import {
  DEFAULT_FILE_PREVIEW_SETTINGS,
  loadFilePreviewSettings,
  saveFilePreviewSettings,
  type FilePreviewKind,
  type FilePreviewSettings,
} from "../filePreviewSettings";
import { fileDisplayKind, isDelimitedSpreadsheet, knownFilePreviewKind } from "../fileTypes";
import { MarkdownFilePreview } from "./MarkdownFilePreview";
import { SpreadsheetFilePreview } from "./SpreadsheetFilePreview";

export interface WorkspaceFileEntry {
  name: string;
  relativePath: string;
  directory: boolean;
  size: number;
  modifiedAt: number | null;
  extension: string;
  line?: number;
  column?: number;
}

interface Props {
  root: string | null;
  active: boolean;
  openFile?: WorkspaceFileEntry;
  focusPreview?: boolean;
  memoryKey?: string;
}

/** 可进入编辑保存的文本类预览（html 走 iframe 预览，进入编辑时再取原文）。 */
const EDITABLE_KINDS: ReadonlySet<FilePreviewKind> = new Set(["code", "markdown", "html"]);
const FILE_TREE_WIDTH_STORAGE_KEY = "crewvela-file-tree-width";
const DEFAULT_FILE_TREE_WIDTH = 260;
const PREVIEW_LABELS: Record<FilePreviewKind, string> = {
  image: "图片",
  pdf: "PDF",
  markdown: "Markdown",
  html: "HTML",
  code: "代码 / 文本",
  binary: "二进制文件",
  video: "视频",
  audio: "音频",
  spreadsheet: "电子表格",
};

function previewKind(entry: WorkspaceFileEntry): FilePreviewKind {
  if (entry.line && isDelimitedSpreadsheet(entry.extension ?? "")) return "code";
  return knownFilePreviewKind(entry.extension ?? "") ?? "code";
}

function FileKindIcon({ entry }: { entry: WorkspaceFileEntry }) {
  if (entry.directory) return <FolderIcon size={15} aria-hidden />;
  const preview = previewKind(entry);
  const kind = preview === "audio" || preview === "spreadsheet" ? preview : fileDisplayKind(preview);
  const Icon = kind === "image" ? FileImageIcon : kind === "video" ? FileVideoIcon
    : kind === "audio" ? FileAudioIcon : kind === "spreadsheet" ? TableIcon : FileIcon;
  return <Icon size={15} className="file-kind-icon" data-file-kind={kind} aria-hidden />;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function loadFileTreeWidth(): number | undefined {
  try {
    const raw = window.localStorage.getItem(FILE_TREE_WIDTH_STORAGE_KEY);
    if (raw === null) return;
    const width = Number(raw);
    if (Number.isFinite(width) && width >= 0) return width;
  } catch {
    // Use the responsive width until the user explicitly resizes the tree.
  }
}

function highlightedLine(line: string): ReactNode[] {
  const parts = line.split(/("[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|\/\/.*$|#.*$|\b(?:const|let|var|function|fn|class|interface|type|return|if|else|for|while|match|use|import|from|export|pub|async|await|true|false|null|None|Some)\b|\b\d+(?:\.\d+)?\b)/g);
  if (parts.length < 512 || typeof IntersectionObserver === "undefined") return highlightParts(parts);
  // Split at token boundaries, not byte offsets inside a string or comment.
  const chunks: ReactNode[] = [];
  const step = Math.max(256, Math.ceil(parts.length / 512));
  for (let start = 0; start < parts.length; start += step) {
    const group = parts.slice(start, start + step);
    chunks.push(<DeferredInline key={start} scrollParent=".file-preview-code pre" text={group.join("")}>
      {() => highlightParts(group)}
    </DeferredInline>);
  }
  return chunks;
}

function highlightParts(parts: string[]): ReactNode[] {
  return parts.map((part, index) => {
    let className = "";
    if (/^['"]/.test(part)) className = "string";
    else if (/^(\/\/|#)/.test(part)) className = "comment";
    else if (/^\d/.test(part)) className = "number";
    else if (/^[A-Za-z_]+$/.test(part)) className = "keyword";
    // A data URL or a single minified literal can itself fill a 2 MiB file.
    // Preserve the token colour while allowing offscreen text to skip layout.
    if (part.length > 8192) {
      const pieces: ReactNode[] = [];
      for (let start = 0; start < part.length;) {
        let end = Math.min(part.length, start + 4096);
        if (end < part.length && /[\uDC00-\uDFFF]/.test(part[end])) end++;
        pieces.push(<span key={start} className="deferred-inline"
          style={{ containIntrinsicSize: `auto ${end - start}ch auto 1lh` }}>{part.slice(start, end)}</span>);
        start = end;
      }
      return <span className={className} key={index}>{pieces}</span>;
    }
    return className ? <span className={className} key={index}>{part}</span> : part;
  });
}

type FileDraft = { content: string; draft: string; error?: string };
// Scrolling and search must still have the full text. Only the visible batches
// need a DOM node per line, token, line number and column marker.
function plainSource(lines: readonly string[], start: number) {
  return <><span aria-hidden="true">{lines.map((_, i) => start + i + 1).join("\n")}</span><code>{lines.join("\n") + "\n"}</code></>;
}

const SourceLine = memo(function SourceLine({ line, number, matched, pointed, column }: {
  line: string; number: number; matched: boolean; pointed: boolean; column?: number;
}) {
  let col = Math.min(Math.max((column ?? 1) - 1, 0), line.length);
  if (col > 0 && /[\uDC00-\uDFFF]/.test(line.charAt(col))) col--;
  const end = col + ((line.codePointAt(col) ?? 0) > 0xffff ? 2 : 1);
  return <div data-source-line={number} className={pointed ? "source-target" : matched ? "match" : ""}>
    <span>{number}</span>
    <code>{!line ? <br /> : pointed && column && col < line.length
      ? <>{highlightedLine(line.slice(0, col))}<mark>{line.slice(col, end)}</mark>{highlightedLine(line.slice(end))}</>
      : highlightedLine(line)}</code>
  </div>;
});

const SourceRows = memo(function SourceRows({ lines, query, target, column }: {
  lines: string[]; query: string; target: number | null; column?: number;
}) {
  const needle = query.toLocaleLowerCase();
  return <DeferredRows items={lines} batchSize={Math.max(64, Math.ceil(lines.length / 512))}
    estimatedHeight={16} scrollParent=".file-preview-code pre" preview={plainSource}
    reveal={target ? (_, index) => index + 1 === target : undefined}>
    {(line, index) => <SourceLine key={index} line={line} number={index + 1}
      pointed={target === index + 1} column={column} matched={!!needle && line.toLocaleLowerCase().includes(needle)} />}
  </DeferredRows>;
});

// Keep unsaved editor buffers across workspace/panel switches in this window.
const workspaceDrafts = new Map<string, Map<string, FileDraft>>();

export function FileExplorerPanel({ root, active, openFile, focusPreview, memoryKey }: Props) {
  const [children, setChildren] = useState<Record<string, WorkspaceFileEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set([""]));
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<WorkspaceFileEntry | null>(null);
  const [content, setContent] = useState("");
  const [loadedTextEntry, setLoadedTextEntry] = useState<WorkspaceFileEntry | null>(null);
  const [markdownSource, setMarkdownSource] = useState<string | null>(null);
  const [markdownAnchor, setMarkdownAnchor] = useState<string>();
  const [mediaUrl, setMediaUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<WorkspaceFileEntry[]>();
  const [searchFiles] = useState(createLocalSearch);
  const [codeQuery, setCodeQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const [editingEntry, setEditingEntry] = useState<WorkspaceFileEntry | null>(null);
  const editing = !!selected && editingEntry === selected;
  const [largeEditor, setLargeEditor] = useState<{
    Editor?: typeof import("./LargeSourceEditor").LargeSourceEditor;
    failure?: string;
  }>();
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [fileTask, setFileTask] = useState<"edit" | "workspace_open_path" | "workspace_reveal_path">();
  const [actionError, setActionError] = useState("");
  const [mediaVersion, setMediaVersion] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<FilePreviewSettings>(loadFilePreviewSettings);
  const settingsRef = useRef(settings);
  const [fileTreeWidth, setFileTreeWidth] = useState(loadFileTreeWidth);
  const [availableWidth, setAvailableWidth] = useState(0);
  const dividerRef = useRef<HTMLDivElement>(null);
  const fileTreeResizeRef = useRef<{ startX: number; startWidth: number; panelWidth: number } | null>(null);
  const selectedRef = useRef(selected);
  const rootRef = useRef(root);
  const previewLoadRef = useRef(0);
  const markdownNavigationRef = useRef(0);
  const actionRequest = useRef(0);
  const rootGenerationRef = useRef(0);
  const directoryRequestsRef = useRef(new Map<string, number>());
  const drafts = useMemo(() => {
    if (!memoryKey) return new Map<string, FileDraft>();
    let buffers = workspaceDrafts.get(memoryKey);
    if (!buffers) { buffers = new Map(); workspaceDrafts.set(memoryKey, buffers); }
    return buffers;
  }, [memoryKey]);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const selectionsRef = useRef(new Map<string, WorkspaceFileEntry>());
  const pendingSavesRef = useRef(new Set<string>());
  const selectedRootRef = useRef(root);
  const appliedOpenFileRef = useRef<WorkspaceFileEntry>();
  const [treeTarget, setTreeTarget] = useState<WorkspaceFileEntry>();
  const treeRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLPreElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const fileStorage = root && memoryKey ? "crewvela-workspace-file:" + JSON.stringify([memoryKey, root]) : null;
  const recordFile = useCallback((entry: WorkspaceFileEntry | null) => {
    if (root && entry) rememberProjectFile(root, entry.relativePath);
    if (!fileStorage) return;
    try {
      if (!entry) localStorage.removeItem(fileStorage);
      else localStorage.setItem(fileStorage, JSON.stringify({ path: entry.relativePath, line: entry.line, column: entry.column }));
    } catch { /* Editing remains available without persistence. */ }
  }, [fileStorage, root]);
  useEffect(() => {
    if (!root || !fileStorage) return;
    let cancelled = false;
    let saved: { path?: unknown; line?: number; column?: number };
    try { saved = JSON.parse(localStorage.getItem(fileStorage) ?? "null"); }
    catch { return; }
    if (typeof saved?.path !== "string" || !saved.path) return;
    const generation = previewLoadRef.current;
    void invoke<WorkspaceFileEntry>("workspace_resolve_terminal_file", { root, path: saved.path })
      .then(entry => {
        if (cancelled || rootRef.current !== root || generation !== previewLoadRef.current || selectedRef.current) return;
        const restored = { ...entry, line: saved.line, column: saved.column };
        selectionsRef.current.set(root, restored);
        selectedRootRef.current = root;
        selectedRef.current = restored;
        setSelected(restored);
      }).catch(reason => {
        if (!cancelled && rootRef.current === root && generation === previewLoadRef.current) setTreeError(String(reason));
      });
    return () => { cancelled = true; };
  }, [root, fileStorage]);
  const fileKey = (workspace: string, path: string) => JSON.stringify([workspace, path]);
  const autoLoadedRootRef = useRef<string | null>(null);
  const lastRootRef = useRef(root);
  selectedRef.current = selected;
  if (rootRef.current !== root) {
    rootRef.current = root;
    ++rootGenerationRef.current;
    ++previewLoadRef.current;
  }
  // A width saved on a maximized panel may put the divider outside a smaller
  // panel. Keep the preference and recover it when there is room again.
  const treeWidth = fileTreeWidth === undefined || (availableWidth && fileTreeWidth > availableWidth)
    ? (availableWidth ? Math.min(DEFAULT_FILE_TREE_WIDTH, Math.floor(availableWidth / 2)) : DEFAULT_FILE_TREE_WIDTH)
    : fileTreeWidth;
  const panelStyle = { "--file-tree-width": `${treeWidth}px` } as CSSProperties;
  useLayoutEffect(() => {
    const panel = dividerRef.current?.parentElement;
    if (!panel) return;
    const update = () => {
      if (panel.clientWidth) setAvailableWidth(panel.clientWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  const loadDirectory = useCallback(async (relativePath: string, force = false) => {
    if (!root || (children[relativePath] && !force)) return;
    const generation = rootGenerationRef.current;
    const request = (directoryRequestsRef.current.get(relativePath) ?? 0) + 1;
    directoryRequestsRef.current.set(relativePath, request);
    const currentRequest = () => rootRef.current === root && generation === rootGenerationRef.current && directoryRequestsRef.current.get(relativePath) === request;
    setLoading((current) => new Set(current).add(relativePath));
    setTreeError(null);
    try {
      const entries = await invoke<WorkspaceFileEntry[]>("workspace_list_directory", {
        root,
        relativePath,
      });
      if (currentRequest()) setChildren((current) => ({ ...current, [relativePath]: entries }));
    } catch (reason) {
      if (currentRequest()) setTreeError(String(reason));
    } finally {
      if (!currentRequest()) return;
      setLoading((current) => {
        const next = new Set(current);
        next.delete(relativePath);
        return next;
      });
    }
  }, [children, root]);

  useEffect(() => {
    if (lastRootRef.current !== root) {
      lastRootRef.current = root;
      autoLoadedRootRef.current = null;
    }
    setChildren({});
    setTreeTarget(undefined);
    setExpanded(new Set([""]));
    const restored = root ? selectionsRef.current.get(root) ?? null : null;
    selectedRootRef.current = root;
    selectedRef.current = restored;
    setSelected(restored);
    setLoading(new Set());
    setSearchResults(undefined);
    setQuery("");
    setEditingEntry(null);
    setDraft("");
    setSaving(Boolean(root && restored && pendingSavesRef.current.has(fileKey(root, restored.relativePath))));
    setContent("");
    setMarkdownSource(null);
    setMarkdownAnchor(undefined);
    setMediaUrl("");
    setError(null);
    setTreeError(null);
    if (root && active && autoLoadedRootRef.current !== root) {
      autoLoadedRootRef.current = root;
      void loadDirectory("", true);
    }
  }, [root]);

  useEffect(() => {
    if (root && active && autoLoadedRootRef.current !== root && !children[""] && !loading.has("")) {
      autoLoadedRootRef.current = root;
      void loadDirectory("");
    }
  }, [active, children, loadDirectory, loading, root]);

  const revealInTree = useCallback((entry: WorkspaceFileEntry) => {
    setQuery("");
    setTreeTarget(entry);
    const ancestors = [""];
    const parts = entry.relativePath.split("/");
    for (let depth = 1; depth < parts.length; depth++) ancestors.push(parts.slice(0, depth).join("/"));
    if (entry.directory) ancestors.push(entry.relativePath);
    setExpanded(current => new Set([...current, ...ancestors]));
    for (const parent of ancestors) void loadDirectory(parent, true);
  }, [loadDirectory]);

  useEffect(() => {
    if (!active || !root || !openFile || appliedOpenFileRef.current === openFile) return;
    appliedOpenFileRef.current = openFile;
    ++previewLoadRef.current;
    selectedRootRef.current = root;
    selectedRef.current = openFile;
    selectionsRef.current.set(root, openFile);
    recordFile(openFile);
    setSelected(openFile);
    setMarkdownAnchor(undefined);
    revealInTree(openFile);
  }, [active, revealInTree, openFile, root]);

  useEffect(() => {
    if (!active || !treeTarget || query || (!treeTarget.directory && selected !== treeTarget)) return;
    const row = treeRef.current?.querySelector<HTMLElement>(".file-tree-row[data-reveal]");
    if (!row) return;
    setTreeTarget(undefined);
    row.scrollIntoView({ block: "nearest" });
    if (treeTarget.directory) row.focus({ preventScroll: true });
  }, [active, children, loading, treeTarget, query, selected]);

  useEffect(() => {
    ++actionRequest.current;
    setFileTask(undefined);
    setActionError("");
    if (!root || !selected || selectedRootRef.current !== root || selectedRef.current !== selected) return;
    let cancelled = false;
    const loadId = ++previewLoadRef.current;
    const kind = previewKind(selected);
    setLoadedTextEntry(null);
    setContent("");
    setMarkdownSource(null);
    setMediaUrl("");
    setCodeQuery("");
    setZoom(1);
    const key = fileKey(root, selected.relativePath);
    const savedDraft = draftsRef.current.get(key);
    setEditingEntry(savedDraft ? selected : null);
    setDraft(savedDraft?.draft ?? "");
    setSaving(pendingSavesRef.current.has(key));
    setError(savedDraft?.error ?? null);
    if (savedDraft) {
      setContent(savedDraft.content);
      setLoadedTextEntry(selected);
      if (kind === "markdown") setMarkdownSource(key);
      return;
    }
    if (!settings[kind]) return;
    const load = async () => {
      try {
        if (["image", "pdf", "video", "audio"].includes(kind) || (kind === "html" && !selected.line)) {
          const path = await invoke<string>("workspace_media_path", {
            root,
            relativePath: selected.relativePath,
          });
          if (!cancelled && loadId === previewLoadRef.current) setMediaUrl(convertFileSrc(path));
        } else if (kind !== "binary" && kind !== "spreadsheet") {
          const text = await invoke<string>("workspace_read_text", {
            root,
            relativePath: selected.relativePath,
          });
          if (!cancelled && loadId === previewLoadRef.current) {
            setContent(text);
            setLoadedTextEntry(selected);
            if (kind === "markdown") setMarkdownSource(key);
          }
        }
      } catch (reason) {
        if (!cancelled && loadId === previewLoadRef.current) setError(String(reason));
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [root, selected, settings]);

  useEffect(() => {
    const needle = query.trim();
    setTreeError(null);
    setSearchResults(undefined);
    if (!root || needle.length < 2) return;
    const generation = rootGenerationRef.current;
    const currentRequest = () => rootRef.current === root && generation === rootGenerationRef.current;
    return searchFiles(
      () => invoke<WorkspaceFileEntry[]>("workspace_search_files", { root, query: needle }),
      entries => { if (currentRequest()) setSearchResults(entries); },
      reason => { if (currentRequest()) setTreeError(String(reason)); },
    );
  }, [query, root, searchFiles]);

  const toggleDirectory = (entry: WorkspaceFileEntry) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(entry.relativePath)) next.delete(entry.relativePath);
      else next.add(entry.relativePath);
      return next;
    });
    if (!expanded.has(entry.relativePath)) void loadDirectory(entry.relativePath);
  };

  const selectFile = useCallback((entry: WorkspaceFileEntry, anchor?: string) => {
    if (!root || selected?.relativePath === entry.relativePath) return;
    setTreeTarget(undefined);
    ++previewLoadRef.current;
    selectedRootRef.current = root;
    selectedRef.current = entry;
    selectionsRef.current.set(root, entry);
    recordFile(entry);
    setSelected(entry);
    setMarkdownAnchor(anchor);
  }, [root, selected, recordFile]);

  const openMarkdownLink = useCallback(async (path: string, anchor?: string) => {
    if (!root || !selected || path === selected.relativePath) return;
    const request = ++markdownNavigationRef.current;
    const generation = previewLoadRef.current;
    const current = () => markdownNavigationRef.current === request && previewLoadRef.current === generation
      && rootRef.current === root && selectedRef.current === selected;
    try {
      const entry = await invoke<WorkspaceFileEntry>("workspace_resolve_terminal_file", { root, path });
      if (current()) selectFile(entry, anchor);
    } catch (reason) {
      if (current()) throw reason;
    }
  }, [root, selected, selectFile]);

  const renderEntries = (relativePath: string, depth = 0): ReactNode => (
    <DeferredRows items={children[relativePath] ?? []} scrollParent=".file-explorer-tree" batchSize={36} estimatedHeight={27}
      reveal={entry => [treeTarget, selected].some(target => target && (target.relativePath === entry.relativePath
        || (entry.directory && target.relativePath.startsWith(entry.relativePath + "/"))))}>
    {entry => (
      <div key={entry.relativePath}>
        <button
          type="button"
          className={`file-tree-row${selected?.relativePath === entry.relativePath ? " selected" : ""}`}
          style={{ paddingLeft: 10 + depth * 14 }}
          data-reveal={treeTarget?.relativePath === entry.relativePath || undefined}
          aria-expanded={entry.directory ? expanded.has(entry.relativePath) : undefined}
          onClick={() => entry.directory ? toggleDirectory(entry) : selectFile(entry)}
          title={entry.relativePath}
        >
          {entry.directory ? <CaretRightIcon className={expanded.has(entry.relativePath) ? "expanded" : ""} size={12} /> : <span className="file-tree-spacer" />}
          <FileKindIcon entry={entry} />
          <span>{entry.name}</span>
        </button>
        {entry.directory && expanded.has(entry.relativePath) && (
          <div>{loading.has(entry.relativePath) ? <p className="file-tree-loading">读取中…</p> : renderEntries(entry.relativePath, depth + 1)}</div>
        )}
      </div>
    )}
    </DeferredRows>
  );

  const updateSetting = (kind: FilePreviewKind) => {
    const current = settingsRef.current;
    const next = { ...current, [kind]: !current[kind] };
    settingsRef.current = next;
    setSettings(next);
    setSettingsError(null);
    try {
      saveFilePreviewSettings(next);
    } catch (reason) {
      setSettingsError(`预览设置未保存：${String(reason)}`);
    }
  };

  const openSelected = async (command: "workspace_open_path" | "workspace_reveal_path") => {
    if (!root || !selected || fileTask) return;
    const request = ++actionRequest.current;
    setFileTask(command);
    setActionError("");
    try {
      await invoke(command, { root, relativePath: selected.relativePath });
    } catch (reason) {
      if (request === actionRequest.current) setActionError(String(reason));
    } finally {
      if (request === actionRequest.current) setFileTask(undefined);
    }
  };

  const closePreview = () => {
    if (saving) return;
    if (editing && draft !== content && !window.confirm("关闭文件预览？未保存的修改将丢失。")) return;

    if (root && selected) draftsRef.current.delete(fileKey(root, selected.relativePath));
    if (root) selectionsRef.current.delete(root);
    recordFile(null);
    // Invalidate pending preview and edit-entry reads before clearing state.
    ++previewLoadRef.current;
    selectedRef.current = null;
    setSelected(null);
    setContent("");
    setMarkdownSource(null);
    setMarkdownAnchor(undefined);
    setMediaUrl("");
    setError(null);
    setCodeQuery("");
    setZoom(1);
    setEditingEntry(null);
    setDraft("");
    setMediaVersion(0);
  };

  const enterEdit = async () => {
    if (!root || !selected || !canEdit || fileTask) return;
    setActionError("");
    setFileTask("edit");
    const request = ++actionRequest.current;
    const loadId = ++previewLoadRef.current;
    try {
      const text = await invoke<string>("workspace_read_text", {
        root,
        relativePath: selected.relativePath,
      });
      if (selectedRef.current === selected && rootRef.current === root && loadId === previewLoadRef.current) {
        draftsRef.current.set(fileKey(root, selected.relativePath), { content: text, draft: text });
        setError(null);
        setLoadedTextEntry(selected);
        setContent(text);
        setDraft(text);
        setEditingEntry(selected);
      }
    } catch (reason) {
      if (selectedRef.current === selected && rootRef.current === root && loadId === previewLoadRef.current) setActionError(String(reason));
    } finally {
      if (request === actionRequest.current) setFileTask(undefined);
    }
  };

  const cancelEdit = () => {
    if (saving || (draft !== content && !window.confirm("放弃未保存的修改？"))) return;
    if (root && selected) draftsRef.current.delete(fileKey(root, selected.relativePath));
    if (root && selected && error) {
      // A failed save may have been a conflict. Reload the actual file once
      // the user has explicitly discarded that draft.
      const refreshed = { ...selected };
      selectionsRef.current.set(root, refreshed);
      setSelected(refreshed);
    }
    setError(null);
    setEditingEntry(null);
    setDraft("");
  };

  const saveDraft = async () => {
    if (!root || !selected || !editing || loadedTextEntry !== selected || saving) return;
    const key = fileKey(root, selected.relativePath);
    if (pendingSavesRef.current.has(key)) return;
    pendingSavesRef.current.add(key);
    const savedText = draft;
    const currentFile = () => rootRef.current === root && selectedRootRef.current === root && selectedRef.current?.relativePath === selected.relativePath;
    setSaving(true);
    setError(null);
    try {
      const size = await invoke<number>("workspace_write_text", {
        root,
        relativePath: selected.relativePath,
        contents: savedText,
        expectedContents: content,
      });
      draftsRef.current.delete(key);
      const updated = { ...selected, size, modifiedAt: Date.now() };
      if (!currentFile()) return;
      selectionsRef.current.set(root, updated);
      setContent(savedText);
      selectedRef.current = updated;
      setSelected(updated);
      setEditingEntry(null);
      setDraft("");
      setMediaVersion((version) => version + 1);
    } catch (reason) {
      const pending = draftsRef.current.get(key);
      if (pending) pending.error = String(reason);
      if (currentFile()) setError(String(reason));
    } finally {
      pendingSavesRef.current.delete(key);
      if (currentFile()) setSaving(false);
    }
  };

  const editorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveDraft();
    }
  };

  const clampFileTreeWidth = (width: number, panelWidth: number) => {
    return Math.max(0, Math.min(panelWidth, width));
  };

  const persistFileTreeWidth = (width: number, panelWidth: number) => {
    const next = clampFileTreeWidth(width, panelWidth);
    setFileTreeWidth(next);
    try {
      window.localStorage.setItem(FILE_TREE_WIDTH_STORAGE_KEY, String(next));
    } catch {
      // 当前窗口仍可继续使用调整后的宽度。
    }
  };

  const startFileTreeResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const panelWidth = event.currentTarget.parentElement?.clientWidth ?? 760;
    fileTreeResizeRef.current = { startX: event.clientX, startWidth: treeWidth, panelWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveFileTreeResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = fileTreeResizeRef.current;
    if (!drag) return;
    // Moving the divider need not rebuild the file tree on every pointer event.
    const width = clampFileTreeWidth(drag.startWidth + drag.startX - event.clientX, drag.panelWidth);
    event.currentTarget.parentElement?.style.setProperty("--file-tree-width", `${width}px`);
    event.currentTarget.setAttribute("aria-valuenow", String(Math.round(width)));
  };

  const stopFileTreeResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = fileTreeResizeRef.current;
    if (!drag) return;
    fileTreeResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const width = event.type === "pointercancel" ? drag.startWidth
      : clampFileTreeWidth(drag.startWidth + drag.startX - event.clientX, drag.panelWidth);
    event.currentTarget.parentElement?.style.setProperty("--file-tree-width", `${width}px`);
    event.currentTarget.setAttribute("aria-valuenow", String(Math.round(width)));
    if (event.type !== "pointercancel") persistFileTreeWidth(width, drag.panelWidth);
  };

  const resizeFileTreeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const panelWidth = event.currentTarget.parentElement?.clientWidth ?? 760;
    persistFileTreeWidth(treeWidth + (event.key === "ArrowLeft" ? 24 : -24), panelWidth);
  };

  const kind = selected ? previewKind(selected) : null;
  const delimited = isDelimitedSpreadsheet(selected?.extension ?? "");
  const canEdit = Boolean(kind && (EDITABLE_KINDS.has(kind) || delimited));
  const previewText = loadedTextEntry === selected ? content : "";
  const codeLines = useMemo(() => previewText.split(/\r?\n/), [previewText]);
  const largeFileEol = useMemo(() => {
    if (kind !== "code" || (codeLines.length < 3000 && content.length < 128 * 1024)) return;
    if (!content.includes("\r")) return "\n";
    // Mixed line endings stay on the existing native editing path.
    if (!/(^|[^\r])\n|\r(?!\n)/.test(content)) return "\r\n";
  }, [content, kind, codeLines.length]);
  useEffect(() => {
    if (!active || !largeFileEol || largeEditor) return;
    let live = true;
    // Start loading on preview so the first edit can reuse the local chunk.
    void import("./LargeSourceEditor").then(module => {
      if (live) setLargeEditor({ Editor: module.LargeSourceEditor });
    }, reason => { if (live) setLargeEditor({ failure: String(reason) }); });
    return () => { live = false; };
  }, [active, largeFileEol, largeEditor]);
  const LargeEditor = largeEditor?.Editor;
  const updateDraft = (next: string) => {
    setDraft(next);
    if (root && selected) draftsRef.current.set(fileKey(root, selected.relativePath), { content, draft: next });
  };
  const targetLine = selected?.line ? Math.min(codeLines.length, Math.max(1, selected.line)) : null;
  const targetColumn = selected?.column ?? 1;
  const outOfRange = selected && loadedTextEntry === selected && selected.line && selected.line > codeLines.length;
  useEffect(() => {
    if (!active || !selected?.line || !targetLine) return;
    if (editing && editorRef.current) {
      const textarea = editorRef.current;
      const lines = textarea.value.split("\n");
      const index = Math.min(selected.line, lines.length) - 1;
      const offset = lines.slice(0, index).reduce((count, line) => count + line.length + 1, 0)
        + Math.min(targetColumn - 1, lines[index].length);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(offset, offset);
      textarea.scrollTop = Math.max(0, index * (parseFloat(getComputedStyle(textarea).lineHeight) || 18) - textarea.clientHeight / 2);
    } else if (!editing) {
      const row = codeRef.current?.querySelector<HTMLElement>(`[data-source-line="${targetLine}"]`);
      (row?.querySelector("mark") ?? row)?.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [active, selected, editing, content, targetLine, targetColumn, largeEditor]);

  return (
    <section className={`file-explorer-panel${focusPreview && selected ? " file-explorer-preview-focus" : ""}`} aria-label="项目文件" style={panelStyle}>
      <div className="file-preview-pane">
        {!selected || !kind ? (
          <EmptyState className="file-preview-empty" icon={<FileIcon size={28} />} title="选择文件进行预览" titleAs="span" />
        ) : (
          <>
            <header>
              <div className="file-preview-file-line">
                <FileKindIcon entry={selected} />
                <strong title={selected.name}>{selected.name}</strong>
                {fileTask ? <span role="status">{fileTask === "edit" ? "正在读取文件…" : "正在打开…"}</span>
                  : <span>{formatBytes(selected.size)} · {PREVIEW_LABELS[kind]}</span>}
              </div>
              <div className="file-preview-header-actions">
                {canEdit && !editing && (
                  <button type="button" aria-label="编辑文件" title="编辑并保存" disabled={!!fileTask}
                    aria-busy={fileTask === "edit" || undefined} onClick={() => void enterEdit()}><PencilSimpleIcon size={15} /></button>
                )}
                <button type="button" aria-label="打开所在目录" title="在资源管理器中显示" disabled={!!fileTask}
                  aria-busy={fileTask === "workspace_reveal_path" || undefined} onClick={() => void openSelected("workspace_reveal_path")}><FolderOpenIcon size={15} /></button>
                <button type="button" aria-label="使用系统应用打开" title="使用系统应用打开" disabled={!!fileTask}
                  aria-busy={fileTask === "workspace_open_path" || undefined} onClick={() => void openSelected("workspace_open_path")}><ArrowSquareOutIcon size={15} /></button>
                <button type="button" aria-label="关闭文件" title="关闭文件" onClick={closePreview} disabled={saving}><XIcon size={15} /></button>
              </div>
            </header>
            {actionError && <div role="alert" className="file-preview-error file-preview-edit-error">{actionError}</div>}
            {editing && loadedTextEntry === selected && (
              <div className="file-preview-edit-bar">
                <span className={draft !== content ? "dirty" : ""}>{draft !== content ? "未保存" : "无改动"}</span>
                <button type="button" onClick={() => void saveDraft()} disabled={saving || draft === content}>
                  <FloppyDiskIcon size={14} /> {saving ? "保存中…" : "保存"}
                </button>
                <button type="button" onClick={cancelEdit} disabled={saving}><XIcon size={14} /> 取消</button>
              </div>
            )}
            {outOfRange ? <p role="status">请求第 {selected.line} 行，当前文件共 {codeLines.length} 行，已定位到末尾。</p> : null}
            {editing && error && <div className="file-preview-error file-preview-edit-error" role="alert">{error}</div>}
            {editing && largeFileEol && largeEditor?.failure && (
              <div role="status" className="file-preview-error file-preview-edit-error">已切换到标准文本框，加载大文件编辑器失败：{largeEditor.failure}</div>
            )}
            {editing && largeFileEol && !largeEditor ? (
              <p className="file-explorer-empty" role="status">正在加载编辑器…</p>
            ) : editing && largeFileEol && LargeEditor && root ? (
              <LargeEditor key={fileKey(root, selected.relativePath)} initialText={draft} lineEnding={largeFileEol}
                label={`编辑 ${selected.name}`} line={targetLine} column={targetColumn} saving={saving}
                onChange={updateDraft} onSave={() => void saveDraft()}
                onUnavailable={reason => setLargeEditor({ failure: String(reason) })} />
            ) : editing ? (
              <textarea
                ref={editorRef}
                className="file-preview-editor"
                wrap={kind === "code" && (codeLines.length >= 1000 || !!largeFileEol) ? "off" : "soft"}
                value={draft}
                disabled={saving}
                onChange={event => updateDraft(event.target.value)}
                onKeyDown={editorKeyDown}
                spellCheck={false}
                aria-label={`编辑 ${selected.name}`}
              />
            ) : !settings[kind] ? (
              <EmptyState
                className="file-preview-empty"
                title={`${PREVIEW_LABELS[kind]}预览已关闭`}
                titleAs="span"
                action={<button type="button" onClick={() => updateSetting(kind)}>启用预览</button>}
              />
            ) : error ? (
              <div className="file-preview-error">{error}</div>
            ) : kind === "image" ? (
              <div className="file-preview-image"><div><button type="button" onClick={() => setZoom((value) => Math.max(.25, value - .25))}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" onClick={() => setZoom((value) => Math.min(4, value + .25))}>＋</button></div>{mediaUrl && <img src={mediaUrl} alt={selected.name} style={{ width: `${zoom * 100}%` }} />}</div>
            ) : kind === "video" ? (
              <div className="file-preview-media">{mediaUrl && <video src={mediaUrl} controls playsInline preload="metadata"
                onError={() => setError("无法播放此视频，可通过标题栏使用系统应用打开。")} />}</div>
            ) : kind === "audio" ? (
              <div className="file-preview-media">{mediaUrl && <audio src={mediaUrl} controls preload="metadata" aria-label={selected.name}
                onError={() => setError("无法播放此音频，可通过标题栏使用系统应用打开。")} />}</div>
            ) : kind === "spreadsheet" && root ? (
              <SpreadsheetFilePreview key={fileKey(root, selected.relativePath)} root={root} path={selected.relativePath} delimited={delimited} />
            ) : kind === "pdf" ? (
              <iframe className="file-preview-frame" title={selected.name} src={mediaUrl} />
            ) : kind === "html" && !selected.line ? (
              <iframe key={mediaVersion} className="file-preview-frame" title={selected.name} src={mediaUrl} sandbox="" />
            ) : kind === "markdown" && root && !selected.line ? (
              <MarkdownFilePreview key={fileKey(root, selected.relativePath)} root={root} path={selected.relativePath}
                anchor={markdownAnchor} content={markdownSource === fileKey(root, selected.relativePath) ? content : ""}
                onOpen={openMarkdownLink} />
            ) : kind === "binary" ? (
              <EmptyState
                className="file-preview-empty"
                icon={<FileIcon size={28} />}
                title="此文件需要使用系统应用打开"
                titleAs="span"
                action={<button type="button" disabled={!!fileTask} onClick={() => void openSelected("workspace_open_path")}>打开文件</button>}
              />
            ) : loadedTextEntry !== selected ? (
              <p className="file-explorer-empty" role="status">正在读取文件…</p>
            ) : (
              <div className="file-preview-code">
                <label><MagnifyingGlassIcon size={13} /><input value={codeQuery} onChange={(event) => setCodeQuery(event.target.value)} placeholder="在文件中查找" /></label>
                <pre ref={codeRef} key={selected.relativePath}><SourceRows lines={codeLines} query={codeQuery} target={targetLine} column={selected.column} /></pre>
              </div>
            )}
          </>
        )}
      </div>
      <div
        ref={dividerRef}
        className="file-preview-divider"
        role="separator"
        aria-label="调整文件树宽度"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={availableWidth || window.innerWidth}
        aria-valuenow={Math.round(treeWidth)}
        tabIndex={0}
        onPointerDown={startFileTreeResize}
        onPointerMove={moveFileTreeResize}
        onPointerUp={stopFileTreeResize}
        onPointerCancel={stopFileTreeResize}
        onDoubleClick={() => {
          setFileTreeWidth(undefined);
          try { window.localStorage.removeItem(FILE_TREE_WIDTH_STORAGE_KEY); }
          catch { /* Automatic sizing still works for this window. */ }
        }}
        onKeyDown={resizeFileTreeWithKeyboard}
      />
      <aside className="file-explorer-browser" aria-label="项目文件树">
        <header className="file-explorer-header">
          <div><FolderIcon size={17} /><strong>项目文件</strong></div>
          <div>
            <button type="button" aria-label="刷新文件树" title="刷新文件树" onClick={() => void loadDirectory("", true)}
              disabled={!root || loading.has("")} aria-busy={loading.has("") || undefined}><ArrowClockwiseIcon size={15} /></button>
            <button type="button" aria-label="文件预览设置" title="文件预览设置" onClick={() => setSettingsOpen((value) => !value)}><GearIcon size={15} /></button>
          </div>
        </header>
        {settingsOpen && (
          <div className="file-preview-settings">
            {Object.entries(PREVIEW_LABELS).map(([value, label]) => (
              <label key={value}><span>{label}</span><input type="checkbox" checked={settings[value as FilePreviewKind]} onChange={() => updateSetting(value as FilePreviewKind)} /></label>
            ))}
          </div>
        )}
        <label className="file-explorer-search">
          <MagnifyingGlassIcon size={14} />
          <input value={query} onChange={event => { setTreeTarget(undefined); setQuery(event.target.value); }} placeholder="筛选文件…" disabled={!root} />
        </label>
        <div className="file-explorer-tree" ref={treeRef}>
          {(treeError || settingsError) && <div role="alert" style={{ padding: 8, color: "var(--danger)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{[treeError, settingsError].filter(Boolean).join("\n")}</div>}
          {!root ? <p className="file-explorer-empty">当前工作区没有可浏览的目录</p> : query.trim().length >= 2 ? (
            treeError ? null : !searchResults ? <p className="file-explorer-empty" role="status">正在搜索项目文件…</p>
            : !searchResults.length ? <p className="file-explorer-empty" role="status">没有找到匹配结果</p>
            : <DeferredRows items={searchResults} scrollParent=".file-explorer-tree" batchSize={36} estimatedHeight={27}>
              {entry => <button type="button" className="file-tree-row file-search-result" key={entry.relativePath}
                onClick={() => entry.directory ? revealInTree(entry) : selectFile(entry)}>
                <span className="file-tree-spacer" /><FileKindIcon entry={entry} /><span>{entry.relativePath}</span>
              </button>}
            </DeferredRows>
          ) : loading.has("") && !children[""] ? <p className="file-explorer-empty">正在读取文件…</p>
            : children[""]?.length === 0 ? <p className="file-explorer-empty">目录为空</p> : renderEntries("")}
        </div>
      </aside>
    </section>
  );
}
