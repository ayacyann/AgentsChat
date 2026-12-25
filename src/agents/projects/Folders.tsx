import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CaretDown,
  Folder,
  FolderOpen,
  Plus,
  Trash,
  Files,
  PaperPlaneTilt,
  ArrowCounterClockwise,
  DotsThree,
  ArrowLeft,
  ArrowsClockwise,
  CaretRight,
  DownloadSimple,
  FileText,
  Plug,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { recoveryMode } from "./recovery";
import {
  ended,
  phases,
  type Project,
  type Job,
  type Flow,
  type Access,
  projectDefault,
  workflowForRoom,
} from "./schema";

type SshProfile = {
  alias: string;
  hostName: string;
  user: string;
  identityFile: string;
  forwards: string[];
  serverAliveInterval?: number;
  serverAliveCountMax?: number;
  tcpKeepAlive?: string;
};
type RemoteEntry = {
  name: string;
  path: string;
  kind: "directory" | "file" | "other" | "unknown";
  bytes: number;
};
type RemoteExecResult = {
  profile: string;
  cwd: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  ok: boolean;
};

function RemoteProjectPicker({
  choose,
  close,
}: {
  choose: (path: string, name: string, access?: Access) => void;
  close: () => void;
}) {
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [profile, setProfile] = useState("");
  const [remotePath, setRemotePath] = useState("~");
  const [rootPath, setRootPath] = useState("~");
  const [localPath, setLocalPath] = useState("");
  const [access, setAccess] = useState<Access>("read");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [preview, setPreview] = useState<{ path: string; text: string } | null>(null);
  const [command, setCommand] = useState("pwd");
  const [commandResult, setCommandResult] = useState<RemoteExecResult | null>(null);
  const [writePath, setWritePath] = useState("");
  const [writeContent, setWriteContent] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    invoke<SshProfile[]>("ssh_profiles")
      .then((items) => {
        if (!live) return;
        setProfiles(items);
        setProfile(items[0]?.alias || "");
      })
      .catch((e) => live && setMessage(String(e)));
    return () => {
      live = false;
    };
  }, []);

  async function test() {
    if (!profile || busy) return;
    setBusy(true);
    setMessage("");
    setReady(false);
    try {
      const result = await invoke<{ ready: boolean; elapsedMs: number }>("ssh_test", {
        profile,
      });
      setReady(result.ready);
      setMessage(result.ready ? `连接成功 · ${result.elapsedMs} ms` : "连接未确认");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function browse(path = remotePath) {
    if (!profile || busy) return;
    setBusy(true);
    setMessage("");
    setPreview(null);
    try {
      const result = await invoke<RemoteEntry[]>("ssh_list_directory", {
        profile,
        path,
      });
      setRemotePath(path);
      setEntries(result);
      setReady(true);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function read(entry: RemoteEntry) {
    if (entry.kind !== "file" || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const text = await invoke<string>("ssh_read_text", {
        profile,
        path: entry.path,
      });
      setPreview({ path: entry.path, text });
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function importProject() {
    if (!profile || !remotePath.trim() || !localPath.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ name: string; path: string }>("ssh_download_project", {
        profile,
        remotePath: remotePath.trim(),
        localPath: localPath.trim().replace(/^"|"$/g, ""),
      });
      choose(result.path, result.name, access);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function executeRemote() {
    if (!profile || !rootPath.trim() || !remotePath.trim() || !command.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<RemoteExecResult>("ssh_exec", {
        profile,
        root: rootPath.trim(),
        cwd: remotePath.trim(),
        command: command.trim(),
        access,
        timeoutSeconds: 300,
      });
      setCommandResult(result);
      setMessage(result.ok ? `命令完成 · ${result.elapsedMs} ms` : `命令退出码 ${result.exitCode}`);
    } catch (e) {
      setCommandResult(null);
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function writeRemoteFile() {
    if (!profile || access === "read" || !rootPath.trim() || !writePath.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ path: string; bytes: number }>("ssh_write_text", {
        profile,
        root: rootPath.trim(),
        path: writePath.trim(),
        content: writeContent,
        access,
      });
      setMessage(`已写入远端 ${result.path} · ${result.bytes} 字节`);
      setWritePath("");
      setWriteContent("");
      await browse(remotePath);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const current = profiles.find((item) => item.alias === profile);
  return (
    <Sheet
      title="连接 SSH 远端项目"
      hint="默认只读。远端命令和文件写入都受当前权限控制，复制到本地后仍可单独设置项目权限。"
      wide
      onClose={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="strong"
            disabled={!profile || !remotePath.trim() || !localPath.trim() || busy}
            onClick={() => void importProject()}
          >
            <DownloadSimple />
            复制到本地并打开
          </button>
        </>
      }
    >
      <div className="remote-ssh-picker">
        <label>
          SSH Host 别名
          <select
            aria-label="SSH Host 别名"
            value={profile}
            disabled={busy || !profiles.length}
            onChange={(e) => {
              setProfile(e.target.value);
              setRemotePath("~");
              setRootPath("~");
              setReady(false);
              setEntries([]);
              setCommandResult(null);
              setMessage("");
            }}
          >
            {!profiles.length && <option value="">未找到 ~/.ssh/config</option>}
            {profiles.map((item) => (
              <option key={item.alias} value={item.alias}>
                {item.alias} · {item.user}@{item.hostName}
              </option>
            ))}
          </select>
        </label>
        {current && (
          <div className="remote-ssh-summary">
            <span>{current.identityFile}</span>
            <span>
              保活 {current.serverAliveInterval ?? 30}s × {current.serverAliveCountMax ?? 6}
            </span>
            {!!current.forwards.length && <span>转发 {current.forwards.join("，")}</span>}
          </div>
        )}
        <div className="inline remote-ssh-actions">
          <button className="soft" disabled={!profile || busy} onClick={() => void test()}>
            <Plug /> 测试连接
          </button>
          <span className={ready ? "remote-ready" : "caption"}>
            {message || "先测试连接，再浏览远端目录"}
          </span>
        </div>
        <label>
          远端项目路径
          <div className="inline">
            <input
              aria-label="远端项目路径"
              value={remotePath}
              placeholder="例如 /home/AYA/project 或 ~/project"
              disabled={busy}
              onChange={(e) => setRemotePath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void browse();
              }}
            />
            <button className="soft" disabled={!profile || busy} onClick={() => void browse()}>
              <ArrowsClockwise /> 浏览
            </button>
          </div>
        </label>
        <div className="remote-root-row">
          <label>
            远端项目根目录
            <input
              aria-label="远端项目根目录"
              value={rootPath}
              placeholder="默认使用 ~，命令和写入不能越出此目录"
              disabled={busy}
              onChange={(e) => setRootPath(e.target.value)}
            />
          </label>
          <button
            className="soft"
            disabled={busy || !remotePath.trim()}
            onClick={() => setRootPath(remotePath)}
          >
            使用当前目录
          </button>
        </div>
        <div className="remote-entries" aria-label="远端目录">
          {!!entries.length && (
            <button className="remote-parent" disabled={busy} onClick={() => void browse(remotePath + "/..") }>
              <ArrowLeft /> 返回上级
            </button>
          )}
          {entries.map((entry) => (
            <button
              key={entry.path}
              className="remote-entry"
              disabled={busy}
              onClick={() =>
                entry.kind === "directory" ? void browse(entry.path) : void read(entry)
              }
            >
              {entry.kind === "directory" ? <Folder /> : <FileText />}
              <span>{entry.name}</span>
              <small>{entry.kind === "directory" ? "目录" : `${entry.bytes.toLocaleString()} 字节`}</small>
              {entry.kind === "directory" && <CaretRight />}
            </button>
          ))}
          {!entries.length && <p className="caption">连接后可以在这里查看远端项目文件。</p>}
        </div>
        {preview && (
          <details className="remote-preview" open>
            <summary>{preview.path}</summary>
            <pre>{preview.text}</pre>
          </details>
        )}
        <section className="remote-console" aria-label="远端任务控制台">
          <div className="remote-console-heading">
            <b>远端任务控制台</b>
            <span className="caption">
              当前目录 {remotePath} · 权限 {access === "read" ? "只读" : access === "write" ? "读写" : "完全"}
            </span>
          </div>
          <div className="inline">
            <input
              aria-label="远端命令"
              value={command}
              placeholder="例如 git status、npm test 或 python script.py"
              disabled={busy}
              onChange={(e) => setCommand(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void executeRemote();
              }}
            />
            <button
              className="soft"
              disabled={busy || !command.trim()}
              onClick={() => void executeRemote()}
            >
              执行命令
            </button>
          </div>
          {commandResult && (
            <pre className={commandResult.ok ? "remote-command-output ok" : "remote-command-output error"}>
              {`退出码 ${commandResult.exitCode} · ${commandResult.elapsedMs} ms\n${commandResult.stdout}${commandResult.stderr ? `\n${commandResult.stderr}` : ""}`}
            </pre>
          )}
        </section>
        {access !== "read" && (
          <section className="remote-write-box" aria-label="远端文件写入">
            <b>写入远端文本文件</b>
            <input
              aria-label="远端写入路径"
              value={writePath}
              placeholder="相对于项目根，例如 src/config.example.json"
              disabled={busy}
              onChange={(e) => setWritePath(e.target.value)}
            />
            <textarea
              aria-label="远端写入内容"
              value={writeContent}
              placeholder="文件内容，最大 512 KiB"
              disabled={busy}
              onChange={(e) => setWriteContent(e.target.value)}
            />
            <button
              className="soft"
              disabled={busy || !writePath.trim()}
              onClick={() => void writeRemoteFile()}
            >
              写入远端文件
            </button>
          </section>
        )}
        <label>
          本地复制目标目录
          <div className="inline">
            <input
              aria-label="本地复制目标目录"
              value={localPath}
              placeholder="选择一个本机目录，远端项目会复制到其中"
              disabled={busy}
              onChange={(e) => setLocalPath(e.target.value)}
            />
            <button
              className="soft"
              disabled={busy}
              onClick={async () => {
                try {
                  const result = await invoke<string | null>("choose_project");
                  if (result) setLocalPath(result);
                } catch (e) {
                  setMessage(String(e));
                }
              }}
            >
              <FolderOpen /> 选择
            </button>
          </div>
        </label>
        <label>
          远端与复制后项目权限
          <select
            aria-label="远端与复制后项目权限"
            value={access}
            disabled={busy}
            onChange={(e) => setAccess(e.target.value as Access)}
          >
            <option value="read">只读 · 默认更安全</option>
            <option value="write">读写 · 允许修改项目文件</option>
            <option value="full">完全权限 · 允许运行已配置测试</option>
          </select>
        </label>
      </div>
    </Sheet>
  );
}

export function FolderPicker({
  projects,
  choose,
  close,
  selected,
}: {
  projects: Project[];
  choose: (path: string, name: string, access?: Access) => void;
  close: () => void;
  selected?: string;
}) {
  const [path, set] = useState(""),
    [err, fail] = useState(""),
    [busy, wait] = useState(false),
    [remote, setRemote] = useState(false);
  if (remote) {
    return <RemoteProjectPicker choose={choose} close={() => setRemote(false)} />;
  }
  const openDir = async (p: string) => {
    if (!p.trim() || busy) return;
    wait(true);
    fail("");
    try {
      const result = await invoke<{ name: string; path: string }>(
        "project_info",
        { path: p.trim().replace(/^"|"$/g, "") },
      );
      choose(result.path, result.name);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  };
  return (
    <Sheet
      title={selected ? "为「" + selected + "」选择项目" : "打开项目文件夹"}
      hint="会话按目录归组。选择后可设置成员和权限，默认只读。"
      onClose={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="strong"
            disabled={!path.trim() || busy}
            onClick={() => openDir(path)}
          >
            打开项目
          </button>
        </>
      }
    >
      <div className="folder-field">
        <label htmlFor="path-input">项目路径</label>
        <div className="inline">
          <input
            id="path-input"
            autoFocus
            placeholder="粘贴本机文件夹路径"
            value={path}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void openDir(path);
            }}
          />
          <button
            className="soft"
            disabled={busy}
            onClick={async () => {
              try {
                const result = await invoke<string | null>("choose_project");
                if (typeof result === "string") {
                  set(result);
                  fail("");
                }
              } catch (e) {
                fail(String(e));
              }
            }}
          >
            <FolderOpen />
            浏览
          </button>
          <button className="soft" disabled={busy} onClick={() => setRemote(true)}>
            SSH 远端
          </button>
        </div>
      </div>
      {err && <p role="alert">{err}</p>}
      {projects.length > 0 && (
        <>
          <h3>已有项目</h3>
          {projects.map((p) => (
            <button
              key={p.id}
              disabled={busy}
              className="path-choice"
              onClick={() => openDir(p.path)}
            >
              <Folder size={21} />
              <span>
                <strong>{p.name}</strong>
                <small>{p.path}</small>
              </span>
            </button>
          ))}
        </>
      )}
    </Sheet>
  );
}
export type Room = {
  id: string;
  projectId?: string;
  seed?: string;
  job?: Job;
  workflow?: Flow;
};
export function FolderList({
  projects,
  rooms,
  workflows,
  onWorkflow,
  onDefault,
  active,
  onVisit,
  onNew,
  onForget,
  onFold,
  disabled,
}: {
  projects: Project[];
  rooms: Room[];
  workflows: Flow[];
  onWorkflow: (id: string, flow: Flow) => void;
  onDefault: (p: Project, flow: Flow) => void;
  active: string;
  onVisit: (r: string) => void;
  onNew: (project: Project) => void;
  onForget: (project: Project) => void;
  onFold: (p: Project) => void;
  disabled: boolean;
}) {
  const [menu, toggle] = useState("");
  const selectedRoom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    toggle("");
    selectedRoom.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <>
      {projects.map((project) => {
        const items = rooms.filter((t) => t.projectId === project.id);
        const defaultFlow = projectDefault(project, workflows);
        const ongoing = items.some((t) => t.job && !ended(t.job.view));
        return (
          <div className="project-folder" key={project.id}>
            <div className="folder-top">
              <button
                title={project.path}
                className="fold"
                aria-expanded={!project.folded}
                aria-label={"展开或收起 " + project.name}
                onClick={() => onFold(project)}
              >
                <CaretDown
                  className={project.folded ? "folded" : ""}
                  size={12}
                />
                {project.folded ? (
                  <Folder size={16} />
                ) : (
                  <FolderOpen size={16} />
                )}
                <span>{project.name}</span>
              </button>
              <button
                disabled={disabled}
                title="新建项目任务"
                aria-label={"新任务 " + project.name}
                onClick={() => onNew(project)}
              >
                <Plus />
              </button>
              <button
                title="文件夹选项"
                aria-label={"文件夹选项 " + project.name}
                onClick={() => toggle(menu === project.id ? "" : project.id)}
              >
                <DotsThree size={18} weight="bold" />
              </button>
            </div>
            {menu === project.id && (
              <div className="folder-menu">
                <small>{project.path}</small>
                <label className="project-flow-default">
                  新任务默认工作流
                  <select
                    aria-label={"默认工作流 " + project.name}
                    value={defaultFlow.id}
                    disabled={disabled}
                    onChange={(e) => {
                      const flow = workflows.find(
                        (f) => f.id === e.target.value,
                      );
                      if (flow) onDefault(project, flow);
                    }}
                  >
                    {workflows.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={disabled || ongoing}
                  onClick={() => {
                    toggle("");
                    onForget(project);
                  }}
                >
                  <Trash size={13} />
                  {ongoing ? "请先结束任务" : "移除本机记录"}
                </button>
              </div>
            )}
            {!project.folded &&
              items.map((t) => {
                const activeRoom = t.id === active;
                const label =
                  t.job?.spec.goal ||
                  (t.seed?.trim() ? "草稿 · " + t.seed.trim() : "新项目任务");
                const current =
                  activeRoom && t.workflow
                    ? workflowForRoom(t.workflow, workflows, t.id)
                    : t.workflow || defaultFlow;
                const recover = t.job && recoveryMode(t.job.view);
                const caption =
                  (t.job?.spec.title || current.title) +
                  (recover === "plan"
                    ? " · 可恢复"
                    : recover
                      ? " · 可重跑"
                      : "");
                return (
                  <div
                    className={"project-entry " + (activeRoom ? "active" : "")}
                    key={t.id}
                    data-room={t.id}
                    ref={activeRoom ? selectedRoom : undefined}
                  >
                    <button
                      disabled={disabled}
                      className={"project-room " + (activeRoom ? "chosen" : "")}
                      onClick={() => onVisit(t.id)}
                      aria-label={label}
                      title={label + " · " + caption}
                    >
                      {t.job && !ended(t.job.view) ? (
                        <span
                          className="activity-dot"
                          title={phases[t.job.view.status]}
                        />
                      ) : recover ? (
                        <ArrowCounterClockwise
                          size={15}
                          aria-label={
                            recover === "plan" ? "可恢复计划" : "可复用任务清单"
                          }
                        />
                      ) : t.job ? (
                        <Files size={14} />
                      ) : (
                        <PaperPlaneTilt size={14} />
                      )}
                      <span>{label}</span>
                    </button>
                    {activeRoom && !t.job ? (
                      <select
                        className="room-flow"
                        disabled={disabled}
                        aria-label={"会话工作流 " + project.name}
                        value={current.id}
                        title="仅切换当前会话的工作流"
                        onChange={(e) => {
                          const flow = workflows.find(
                            (f) => f.id === e.target.value,
                          );
                          if (flow) onWorkflow(t.id, flow);
                        }}
                      >
                        {current.id.startsWith("saved-") && (
                          <option value={current.id}>
                            {current.title} · 会话版本
                          </option>
                        )}
                        {workflows.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        disabled={disabled}
                        className="room-flow"
                        title={caption}
                        aria-label={"打开 " + caption + " · " + label}
                        onClick={() => onVisit(t.id)}
                      >
                        {caption}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </>
  );
}
