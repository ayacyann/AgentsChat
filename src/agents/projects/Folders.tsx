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
  SidebarSimple,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { Portrait } from "../Portrait";
import { SidebarResize } from "../SidebarResize";
import { recoveryMode } from "./recovery";
import {
  ended,
  phases,
  type Project,
  type Job,
  type Flow,
  type Access,
  type RemoteProject,
  levels,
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
type RemoteChatTurn = { role: "user" | "assistant"; text: string; model?: string };

function RemoteProjectPicker({
  choose,
  close,
}: {
  choose: (
    path: string,
    name: string,
    access?: Access,
    remote?: RemoteProject,
  ) => void;
  close: () => void;
}) {
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [profile, setProfile] = useState("");
  const [configFile, setConfigFile] = useState("");
  const [remotePath, setRemotePath] = useState("~");
  const [rootPath, setRootPath] = useState("~");
  const [localPath, setLocalPath] = useState("");
  const [access, setAccess] = useState<Access>("read");
  const [executionMode, setExecutionMode] = useState<"local" | "remote">("local");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [preview, setPreview] = useState<{ path: string; text: string } | null>(null);
  const [command, setCommand] = useState("pwd");
  const [commandResult, setCommandResult] = useState<RemoteExecResult | null>(null);
  const [writePath, setWritePath] = useState("");
  const [writeContent, setWriteContent] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  async function loadProfiles(path = configFile) {
    try {
      const items = await invoke<SshProfile[]>("ssh_profiles", { configFile: path.trim() || null });
      setProfiles(items);
      setProfile(items[0]?.alias || "");
      setMessage(items.length ? `已读取 ${items.length} 个 SSH Host` : "配置文件中没有可用 Host");
    } catch (e) {
      setMessage(String(e));
    }
  }
  useEffect(() => {
    let live = true;
    invoke<SshProfile[]>("ssh_profiles", { configFile: null })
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
  function openRemote() {
    if (!profile || !remotePath.trim() || !rootPath.trim() || !ready || busy) return;
    const last = remotePath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || profile;
    choose(
      `ssh://${profile}/${rootPath.trim().replace(/^[/\\]+/, "")}`,
      `${profile} · ${last}`,
      access,
      { profile, root: rootPath.trim(), cwd: remotePath.trim(), access, executionMode, configFile: configFile.trim() || undefined },
    );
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
      hint="不需要复制到本地即可浏览、读取和执行远端任务。实验结果可只读查看，按需下载；命令和写入都受当前权限控制。"
      wide
      onClose={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="soft"
            disabled={!profile || !remotePath.trim() || !rootPath.trim() || !ready || busy}
            onClick={openRemote}
          >
            打开远端会话
          </button>
          <button
            className="strong"
            disabled={!profile || !remotePath.trim() || !localPath.trim() || busy}
            onClick={() => void importProject()}
          >
            <DownloadSimple />
            下载副本并打开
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
        <label>
          SSH 配置文件（可选）
          <div className="inline">
            <input aria-label="SSH 配置文件" value={configFile} placeholder="默认使用 ~/.ssh/config" onChange={(e) => setConfigFile(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void loadProfiles(); }} />
            <button className="soft" disabled={busy} onClick={() => void loadProfiles()}>读取配置</button>
          </div>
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
        <p className="remote-session-note">
          远端根目录只用于限制命令与写入范围。打开远端会话后不会创建本地副本，只有点击“下载副本并打开”才会复制文件。
        </p>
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
          <details className="remote-advanced">
            <summary>高级操作 · 写入远端文本文件</summary>
            <section className="remote-write-box" aria-label="远端文件写入">
              <p className="caption">通常只需读取和执行远端任务。展开后才会启用远端文件写入。</p>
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
          </details>
        )}
        <label>
          可选的本地下载目标目录
          <div className="inline">
            <input
              aria-label="本地复制目标目录"
              value={localPath}
              placeholder="仅在需要本地分析时选择目录"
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
        <label>
          任务执行位置
          <select
            aria-label="任务执行位置"
            value={executionMode}
            disabled={busy}
            onChange={(e) => setExecutionMode(e.target.value as "local" | "remote")}
          >
            <option value="local">本地 Agent 执行 · 通过 SSH 读取远端上下文</option>
            <option value="remote">远端 Agent 执行 · 在远端工作区运行任务</option>
          </select>
        </label>
      </div>
    </Sheet>
  );
}

/** Compact project settings used from the sidebar menu. The full SSH browser
 * remains available when opening a new remote project, while existing remote
 * projects only need these persistent settings in a sheet. */
export function RemoteConfigSheet({
  project,
  close,
  save,
}: {
  project: Project;
  close: () => void;
  save: (project: Project) => void;
}) {
  const current = project.remote;
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [profile, setProfile] = useState(current?.profile || "");
  const [root, setRoot] = useState(current?.root || "~");
  const [cwd, setCwd] = useState(current?.cwd || current?.root || "~");
  const [access, setAccess] = useState<Access>(current?.access || "read");
  const [executionMode, setExecutionMode] = useState<"local" | "remote">(current?.executionMode || "local");
  const [configFile, setConfigFile] = useState(current?.configFile || "");
  const [cliCommand, setCliCommand] = useState(current?.cliCommand || "");
  const [cliModel, setCliModel] = useState(current?.cliModel || "");
  const [modelListCommand, setModelListCommand] = useState(current?.modelListCommand || "");
  const [remoteModels, setRemoteModels] = useState<string[]>(current?.remoteModels || []);
  const [configText, setConfigText] = useState("");
  const [configBusy, setConfigBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    invoke<SshProfile[]>("ssh_profiles", { configFile: current?.configFile || null }).then((items) => {
      setProfiles(items);
      if (!profile) setProfile(items[0]?.alias || "");
    }).catch((e) => setMessage(String(e)));
    invoke<{ content: string }>("ssh_config_read", { configFile: current?.configFile || null }).then((result) => setConfigText(result.content || "")).catch(() => undefined);
  }, []);
  async function saveConfigFile() {
    if (configBusy) return;
    setConfigBusy(true);
    try {
      const result = await invoke<{ path: string }>("ssh_config_write", { configFile: configFile.trim() || "~/.ssh/config", content: configText });
      setConfigFile(result.path);
      const items = await invoke<SshProfile[]>("ssh_profiles", { configFile: result.path });
      setProfiles(items);
      if (!items.some((item) => item.alias === profile)) setProfile(items[0]?.alias || "");
      setMessage(`已保存 SSH 配置 · ${result.path}`);
    } catch (e) { setMessage(String(e)); } finally { setConfigBusy(false); }
  }
  async function testSsh() {
    if (!profile || testBusy) return;
    setTestBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ ready: boolean; elapsedMs: number }>("ssh_test", { profile });
      setMessage(result.ready ? `SSH 连接通过 · ${result.elapsedMs} ms` : "SSH 连接未确认");
    } catch (e) {
      setMessage(`SSH 连接失败 · ${String(e)}`);
    } finally {
      setTestBusy(false);
    }
  }
  async function testCli() {
    if (!profile || !root.trim() || !cwd.trim() || testBusy) return;
    setTestBusy(true);
    setMessage("");
    const command = cliCommand.trim()
      ? cliCommand.trim().split("{model}").join(cliModel.trim() || "default")
      : "echo AgentsChat-CLI-ready";
    try {
      const result = await invoke<RemoteExecResult>("ssh_exec", {
        profile,
        root: root.trim(),
        cwd: cwd.trim(),
        command,
        access: "read",
        timeoutSeconds: 30,
      });
      setMessage(result.ok ? `CLI 连接通过 · ${result.stdout.trim() || command}` : `CLI 测试失败 · ${result.stderr || `退出码 ${result.exitCode}`}`);
    } catch (e) {
      setMessage(`CLI 测试失败 · ${String(e)}`);
    } finally {
      setTestBusy(false);
    }
  }
  async function discoverModels() {
    if (!profile || !root.trim() || !cwd.trim() || !modelListCommand.trim() || testBusy) return;
    setTestBusy(true);
    setMessage("");
    try {
      const result = await invoke<RemoteExecResult>("ssh_exec", { profile, root: root.trim(), cwd: cwd.trim(), command: modelListCommand.trim(), access: "read", timeoutSeconds: 30 });
      if (!result.ok) throw Error(result.stderr || `退出码 ${result.exitCode}`);
      const values = result.stdout.split(/\r?\n|,|\s+/).map((value) => value.trim()).filter((value) => value && value.length < 160 && !/^(model|models|id|name|[-_=]+)$/i.test(value));
      const unique = [...new Set(values)].slice(0, 100);
      setRemoteModels(unique);
      setMessage(`已读取远端模型目录 · ${unique.length} 项`);
    } catch (e) { setMessage(`读取模型目录失败 · ${String(e)}`); }
    finally { setTestBusy(false); }
  }
  return <Sheet title={`配置远端项目 · ${project.name}`} hint="这里保存 SSH、目录、权限、工作流执行位置和远端 CLI 配置。远端文件仍保留在远端。" onClose={close} footer={<><button onClick={close}>取消</button><button className="strong" disabled={!profile || !root.trim() || !cwd.trim()} onClick={() => { save({ ...project, remote: { profile, root: root.trim(), cwd: cwd.trim(), access, executionMode, configFile: configFile.trim() || undefined, cliCommand: cliCommand.trim() || undefined, cliModel: cliModel.trim() || undefined, modelListCommand: modelListCommand.trim() || undefined, remoteModels: remoteModels.length ? remoteModels : undefined }, config: { ...project.config, permission: access } }); close(); }}>保存配置</button></>}>
    <div className="remote-config-sheet">
      <label>SSH Host 别名<select aria-label="SSH Host 别名" value={profile} onChange={(e) => setProfile(e.target.value)}>{!profiles.length && <option value="">未找到 ~/.ssh/config</option>}{profiles.map((item) => <option key={item.alias} value={item.alias}>{item.alias} · {item.user}@{item.hostName}</option>)}</select></label>
      <label>远端项目根目录<input aria-label="远端项目根目录" value={root} onChange={(e) => setRoot(e.target.value)} /></label>
      <label>远端当前目录<input aria-label="远端当前目录" value={cwd} onChange={(e) => setCwd(e.target.value)} /></label>
      <label>远端权限<select aria-label="远端权限" value={access} onChange={(e) => setAccess(e.target.value as Access)}><option value="read">只读</option><option value="write">读写</option><option value="full">完全权限</option></select></label>
      <label>任务执行位置<select aria-label="任务执行位置" value={executionMode} onChange={(e) => setExecutionMode(e.target.value as "local" | "remote")}><option value="local">本地 Agent 执行</option><option value="remote">远端 Agent 执行</option></select></label>
      <section className="remote-agent-config" aria-label="远端 Agent 配置">
        <div className="remote-console-heading"><b>远端 Agent / CLI</b><span className="caption">远端执行时使用，留空只测试 SSH Shell</span></div>
        <label>远端 CLI 命令<input aria-label="远端 CLI 命令" value={cliCommand} placeholder="例如 codex exec --model {model} 或 echo AgentsChat-CLI-ready" onChange={(e) => setCliCommand(e.target.value)} /></label>
        <label>远端模型 ID<input aria-label="远端模型 ID" value={cliModel} placeholder="例如 gpt-6.3-astra" onChange={(e) => setCliModel(e.target.value)} /></label>
        {!!remoteModels.length && <label>已发现的远端模型<select aria-label="已发现的远端模型" value={cliModel} onChange={(e) => setCliModel(e.target.value)}><option value="">选择远端模型</option>{remoteModels.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>}
        <label>远端模型目录命令<input aria-label="远端模型目录命令" value={modelListCommand} placeholder="可选，例如 codex models 或 codebuddy models" onChange={(e) => setModelListCommand(e.target.value)} /></label>
        <div className="inline remote-ssh-actions"><button className="soft" disabled={!profile || testBusy} onClick={() => void testSsh()}>测试 SSH</button><button className="soft" disabled={!profile || !root.trim() || !cwd.trim() || testBusy} onClick={() => void testCli()}>测试 CLI</button><button className="soft" disabled={!profile || !root.trim() || !cwd.trim() || !modelListCommand.trim() || testBusy} onClick={() => void discoverModels()}>读取远端模型</button></div>
      </section>
      <details className="remote-advanced"><summary>高级 · 自定义 SSH 配置文件</summary><div className="remote-write-box"><p className="caption">默认读取 ~/.ssh/config。填写其他路径后，可在这里直接维护 Host、HostName、User、IdentityFile 和转发配置。</p><input aria-label="SSH 配置文件路径" value={configFile} placeholder="默认 ~/.ssh/config，也可以填写项目专用文件" onChange={(e) => setConfigFile(e.target.value)} /><textarea aria-label="SSH 配置文件内容" value={configText} onChange={(e) => setConfigText(e.target.value)} placeholder={'Host example\n  HostName 192.0.2.10\n  User user\n  IdentityFile ~/.ssh/id_ed25519'} /><button className="soft" disabled={configBusy} onClick={() => void saveConfigFile()}>保存并重新读取 SSH 配置</button></div></details>
      {message && <p role="alert">{message}</p>}
    </div>
  </Sheet>;
}

/**
 * Persistent remote project surface. It deliberately keeps the working tree
 * on the SSH host. The optional download action is an explicit escape hatch,
 * not part of opening the project.
 */
export function RemoteSessionPanel({
  project,
  onChange,
  remove,
  pool = true,
  poolWidth = 320,
  onResizePool,
  togglePool,
  onChat,
  chatHistory = [],
  workflow,
  workflows = [],
  onWorkflow,
}: {
  project: Project;
  onChange: (project: Project) => void;
  remove: () => void;
  pool?: boolean;
  poolWidth?: number;
  onResizePool?: (width: number) => void;
  togglePool?: () => void;
  onChat?: (message: string, members: string[], remoteContext?: string) => Promise<void>;
  chatHistory?: RemoteChatTurn[];
  workflow?: Flow;
  workflows?: Flow[];
  onWorkflow?: (flow: Flow) => void;
}) {
  const remote = project.remote;
  const [remotePath, setRemotePath] = useState(remote?.cwd || remote?.root || "~");
  const [rootPath, setRootPath] = useState(remote?.root || "~");
  const [access, setAccess] = useState<Access>(remote?.access || "read");
  const [executionMode, setExecutionMode] = useState<"local" | "remote">(remote?.executionMode || "local");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [preview, setPreview] = useState<{ path: string; text: string } | null>(null);
  const [command, setCommand] = useState("pwd");
  const [commandResult, setCommandResult] = useState<RemoteExecResult | null>(null);
  const [writePath, setWritePath] = useState("");
  const [writeContent, setWriteContent] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [chat, setChat] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatMembers, setChatMembers] = useState<string[]>(() =>
    project.config.members.map((member) => member.route.id),
  );

  useEffect(() => {
    if (!remote) return;
    setRemotePath(remote.cwd || remote.root || "~");
    setRootPath(remote.root || "~");
    setAccess(remote.access || "read");
    setExecutionMode(remote.executionMode || "local");
  }, [remote?.profile, remote?.root, remote?.cwd, remote?.access, remote?.executionMode]);
  useEffect(() => {
    if (!remote) return;
    invoke("ssh_set_config", { configFile: remote.configFile || null }).catch((e) => setMessage(String(e)));
  }, [remote?.configFile]);

  function persist(next: Partial<RemoteProject>) {
    if (!remote) return;
    const updated = { ...remote, ...next };
    onChange({
      ...project,
      remote: updated,
      config: { ...project.config, permission: updated.access },
    });
  }
  async function test() {
    if (!remote || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ ready: boolean; elapsedMs: number }>("ssh_test", {
        profile: remote.profile,
      });
      setReady(result.ready);
      setMessage(result.ready ? `连接成功 · ${result.elapsedMs} ms` : "连接未确认");
    } catch (e) {
      setMessage(String(e));
      setReady(false);
    } finally {
      setBusy(false);
    }
  }
  async function testRemoteCli() {
    if (!remote || busy || !remote.cliCommand?.trim()) return;
    setBusy(true);
    setMessage("");
    const command = remote.cliCommand.trim().split("{model}").join(remote.cliModel?.trim() || "default");
    try {
      const result = await invoke<RemoteExecResult>("ssh_exec", {
        profile: remote.profile,
        root: rootPath.trim(),
        cwd: remotePath.trim(),
        command,
        access: "read",
        timeoutSeconds: 30,
      });
      setMessage(result.ok ? `远端 CLI 连接通过 · ${result.stdout.trim() || command}` : `远端 CLI 测试失败 · ${result.stderr || `退出码 ${result.exitCode}`}`);
    } catch (e) {
      setMessage(`远端 CLI 测试失败 · ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }
  async function browse(path = remotePath) {
    if (!remote || busy) return;
    setBusy(true);
    setMessage("");
    setPreview(null);
    try {
      const result = await invoke<RemoteEntry[]>("ssh_list_directory", {
        profile: remote.profile,
        path,
      });
      setRemotePath(path);
      setEntries(result);
      setReady(true);
      persist({ cwd: path });
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function read(entry: RemoteEntry) {
    if (!remote || entry.kind !== "file" || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const text = await invoke<string>("ssh_read_text", {
        profile: remote.profile,
        path: entry.path,
      });
      setPreview({ path: entry.path, text });
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function executeRemote() {
    if (!remote || !rootPath.trim() || !remotePath.trim() || !command.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<RemoteExecResult>("ssh_exec", {
        profile: remote.profile,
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
    if (!remote || access === "read" || !rootPath.trim() || !writePath.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ path: string; bytes: number }>("ssh_write_text", {
        profile: remote.profile,
        root: rootPath.trim(),
        path: writePath.trim(),
        content: writeContent,
        access,
      });
      setMessage(`已写入远端 ${result.path} · ${result.bytes} 字节`);
      setWritePath("");
      setWriteContent("");
      const refreshed = await invoke<RemoteEntry[]>("ssh_list_directory", {
        profile: remote.profile,
        path: remotePath,
      });
      setEntries(refreshed);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!remote || !remotePath.trim() || !localPath.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ name: string; path: string }>("ssh_download_project", {
        profile: remote.profile,
        remotePath: remotePath.trim(),
        localPath: localPath.trim().replace(/^"|"$/g, ""),
      });
      setMessage(`已下载副本 ${result.name} · ${result.path}`);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!remote) return null;
  const permissionLabel = access === "read" ? "只读" : access === "write" ? "读写" : "完全";
  const members = project.config.members;
  async function sendChat() {
    const text = chat.trim();
    if (!text || !onChat || chatBusy) return;
    setChatBusy(true);
    try {
      const context = [
        `任务执行位置：${executionMode === "remote" ? "远端 Agent" : "本地 Agent"}`,
        `远端目录：${remotePath}`,
        entries.length ? `目录清单：${entries.map((entry) => `${entry.kind === "directory" ? "目录" : "文件"} ${entry.name}`).join("；")}` : "",
        preview ? `当前读取文件 ${preview.path}：\n${preview.text.slice(0, 12000)}` : "",
        commandResult ? `最近命令 ${commandResult.command}（退出码 ${commandResult.exitCode}）：\n${commandResult.stdout}\n${commandResult.stderr}` : "",
      ].filter(Boolean).join("\n");
      await onChat(text, chatMembers, context);
      setChat("");
    } finally {
      setChatBusy(false);
    }
  }
  return (
    <>
    <main className="project-main remote-session-main">
      <header>
        <div className="project-caption">
          <b><Plug weight="duotone" size={19} />SSH 远端会话 · {project.name}</b>
          <small className="mono-path" title={remote.root}>{remote.profile} · {remote.root}</small>
        </div>
        <button title="重新测试连接" aria-label="重新测试连接" disabled={busy} onClick={() => void test()}>
          <ArrowsClockwise size={18} />
        </button>
        <button title={pool ? "隐藏远端模型池" : "显示远端模型池"} aria-label={pool ? "隐藏远端模型池" : "显示远端模型池"} onClick={togglePool}>
          <SidebarSimple size={18} />
        </button>
        <button title="删除远端会话" aria-label="删除远端会话" disabled={busy} onClick={remove}>
          <Trash size={18} />
        </button>
      </header>
      <div className="project-scroll remote-session-scroll">
        {workflow && <section className="remote-workflow-bar" aria-label="远端会话工作流"><label><b>当前远端工作流</b><select aria-label="当前远端工作流" value={workflow.id} onChange={(e) => { const next = workflows.find((item) => item.id === e.target.value); if (next) onWorkflow?.(next); }}>{workflows.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><small>{workflow.stages.map((stage) => stage.title).join(" → ")}</small></section>}
        <details className="remote-tools">
          <summary>远端工作区工具 · 浏览目录、读取文件和执行命令</summary>
        <div className="remote-session-banner">
          <div>
            <strong>{executionMode === "remote" ? "远端 Agent 执行" : "本地 Agent 执行"}</strong>
            <p>{executionMode === "remote" ? "任务由远端工作区执行，主控通过 SSH 获取进度和结果。" : "本地 Agent 通过 SSH 读取远端上下文并分析，文件仍保留在远端。"} 浏览和读取不会复制到本机，只有明确下载时才创建本地副本。</p>
          </div>
          <label className="remote-execution-mode">任务执行位置<select aria-label="任务执行位置" value={executionMode} disabled={busy} onChange={(e) => { const next = e.target.value as "local" | "remote"; setExecutionMode(next); persist({ executionMode: next }); }}><option value="local">本地 Agent</option><option value="remote">远端 Agent</option></select></label>
          <button className="soft" disabled={busy} onClick={() => void test()}>{ready ? "连接已确认" : "测试 SSH"}</button>
          {remote.cliCommand && <button className="soft" disabled={busy} onClick={() => void testRemoteCli()}>测试 CLI</button>}
        </div>
        <div className="remote-session-grid">
          <section className="remote-session-card" aria-label="远端目录浏览">
            <div className="remote-console-heading">
              <b>远端项目目录</b>
              <span className="caption">根目录 {rootPath} · 当前 {remotePath}</span>
            </div>
            <div className="remote-root-row">
              <label>远端根目录<input aria-label="远端根目录" value={rootPath} disabled={busy} onChange={(e) => setRootPath(e.target.value)} onBlur={() => persist({ root: rootPath })} /></label>
              <button className="soft" disabled={busy || !remotePath.trim()} onClick={() => setRootPath(remotePath)}>使用当前目录</button>
            </div>
            <div className="inline remote-ssh-actions">
              <input aria-label="远端当前目录" value={remotePath} disabled={busy} onChange={(e) => setRemotePath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void browse(); }} />
              <button className="soft" disabled={busy} onClick={() => void browse()}><ArrowsClockwise /> 浏览</button>
            </div>
            <div className="remote-entries" aria-label="远端目录">
              {!!entries.length && <button className="remote-parent" disabled={busy} onClick={() => void browse(remotePath + "/..")}><ArrowLeft /> 返回上级</button>}
              {entries.map((entry) => <button key={entry.path} className="remote-entry" disabled={busy} onClick={() => entry.kind === "directory" ? void browse(entry.path) : void read(entry)}>{entry.kind === "directory" ? <Folder /> : <FileText />}<span>{entry.name}</span><small>{entry.kind === "directory" ? "目录" : `${entry.bytes.toLocaleString()} 字节`}</small>{entry.kind === "directory" && <CaretRight />}</button>)}
              {!entries.length && <p className="caption">点击“浏览”查看远端文件，读取结果不会写入本机。</p>}
            </div>
            {preview && <details className="remote-preview" open><summary>{preview.path}</summary><pre>{preview.text}</pre></details>}
          </section>
          <section className="remote-session-card" aria-label="远端任务控制台">
            <div className="remote-console-heading"><b>远端任务控制台</b><span className="caption">当前目录 {remotePath} · 权限 {permissionLabel}</span></div>
            <div className="inline"><input aria-label="远端命令" value={command} disabled={busy} onChange={(e) => setCommand(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void executeRemote(); }} /><button className="soft" disabled={busy || !command.trim()} onClick={() => void executeRemote()}>执行命令</button></div>
            {commandResult && <pre className={commandResult.ok ? "remote-command-output ok" : "remote-command-output error"}>{`退出码 ${commandResult.exitCode} · ${commandResult.elapsedMs} ms\n${commandResult.stdout}${commandResult.stderr ? `\n${commandResult.stderr}` : ""}`}</pre>}
            <label>执行权限<select aria-label="执行权限" value={access} disabled={busy} onChange={(e) => { const next = e.target.value as Access; setAccess(next); persist({ access: next }); }}>{<><option value="read">只读 · 禁止写入和危险命令</option><option value="write">读写 · 允许项目范围内修改</option><option value="full">完全 · 允许运行配置测试</option></>}</select></label>
            {access !== "read" && <details className="remote-advanced"><summary>高级操作 · 写入远端文本文件</summary><div className="remote-write-box"><p className="caption">通常只需读取和执行远端任务。展开后才会启用远端文件写入。</p><input aria-label="远端写入路径" value={writePath} placeholder="相对于项目根，例如 src/config.example.json" disabled={busy} onChange={(e) => setWritePath(e.target.value)} /><textarea aria-label="远端写入内容" value={writeContent} placeholder="文件内容，最大 512 KiB" disabled={busy} onChange={(e) => setWriteContent(e.target.value)} /><button className="soft" disabled={busy || !writePath.trim()} onClick={() => void writeRemoteFile()}>写入远端文件</button></div></details>}
          </section>
        </div>
        <section className="remote-download-card"><div><b>按需下载副本</b><p>大型实验结果可以留在远端。只在需要本地工具分析时选择目标目录。</p></div><div className="inline"><input aria-label="本地下载目标目录" value={localPath} placeholder="可选的本地下载目标目录" disabled={busy} onChange={(e) => setLocalPath(e.target.value)} /><button className="soft" disabled={busy} onClick={async () => { try { const result = await invoke<string | null>("choose_project"); if (result) setLocalPath(result); } catch (e) { setMessage(String(e)); } }}><FolderOpen /> 选择</button><button className="soft" disabled={busy || !localPath.trim()} onClick={() => void download()}><DownloadSimple /> 下载副本</button></div></section>
        </details>
        <section className="remote-chat-card" aria-label="远端项目主控对话">
          <div className="remote-console-heading"><b>远端项目主控对话</b><span className="caption">{executionMode === "remote" ? "远端 Agent 执行任务，主控通过 SSH 获取结果" : "本地 Agent 通过 SSH 读取当前远端目录后分析"}</span></div>
          {!!chatHistory.length && <div className="remote-chat-history">{chatHistory.slice(-8).map((turn, index) => <div key={`${turn.role}-${index}`} className={turn.role === "user" ? "remote-chat-turn user" : "remote-chat-turn assistant"}><b>{turn.role === "user" ? "你" : turn.model || "主控"}</b><p>{turn.text}</p></div>)}</div>}
          <textarea aria-label="远端项目主控消息" value={chat} disabled={chatBusy || !onChat} placeholder="让主控分析远端实验、论文资料或项目文件。Enter 发送，Shift / Ctrl + Enter 换行" onChange={(e) => setChat(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); void sendChat(); } }} />
          <button className="soft" disabled={!chat.trim() || chatBusy || !onChat} onClick={() => void sendChat()}>{chatBusy ? "主控处理中…" : "发送给主控"}</button>
        </section>
        {message && <p className="remote-session-message" role="status">{message}</p>}
      </div>
    </main>
    {pool && <aside className="project-aside remote-agent-aside" aria-label="远端会话模型池">
      <header><strong>远端会话模型池 · {members.length}</strong><button className="close" onClick={togglePool}>关闭</button></header>
      {onResizePool && <SidebarResize side="right" width={poolWidth} min={260} max={520} onResize={onResizePool} />}
      <div className="aside-controls"><b>本轮可用成员</b><small>每次远端分析可重新选择，不会固定带入下一轮</small></div>
      <div className="remote-agent-summary">
        <b>{executionMode === "remote" ? "远端 Agent 配置" : "本地 Agent · SSH 上下文"}</b>
        <small>{remote.cliCommand ? `${remote.cliCommand}${remote.cliModel ? ` · ${remote.cliModel}` : ""}` : "未配置远端 CLI，当前使用项目模型池"}</small>
        {!!remote.remoteModels?.length && <label>远端模型<select aria-label="当前远端模型" value={remote.cliModel || ""} onChange={(e) => persist({ cliModel: e.target.value || undefined })}><option value="">按本轮成员模型</option>{remote.remoteModels.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>}
      </div>
      <div className="seat-stack">
        {members.map((member, index) => {
          const main = index === project.config.main - 1;
          const selected = chatMembers.includes(member.route.id);
          return <div className="project-seat" key={member.route.id}>
            <div className="inline"><Portrait route={member.route} size={36} /><div className="flex-text"><b>{member.label}</b><small>{member.route.model}</small></div><span className="seat-tag">{main ? "主控" : "成员"}</span></div>
            <label className="remote-member-toggle"><input type="checkbox" checked={selected || main} disabled={main} onChange={(e) => setChatMembers((current) => e.target.checked ? [...new Set([...current, member.route.id])] : current.filter((id) => id !== member.route.id))} /> 本轮允许参与主控分析</label>
            <small className="seat-note">{levels[member.access]} · {member.skill || "未填写专长"}</small>
          </div>;
        })}
      </div>
    </aside>}
    </>
  );
}

export function FolderPicker({
  projects,
  choose,
  close,
  selected,
}: {
  projects: Project[];
  choose: (
    path: string,
    name: string,
    access?: Access,
    remote?: RemoteProject,
  ) => void;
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
              onClick={() =>
                p.remote
                  ? choose(p.path, p.name, p.remote.access, p.remote)
                  : openDir(p.path)
              }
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
  onConfigureProject,
  onOpenDirectory,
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
  onConfigureProject?: (project: Project) => void;
  onOpenDirectory?: (project: Project) => void;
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
          <div className="project-folder" key={project.id} onContextMenu={(event) => { event.preventDefault(); toggle(project.id); }}>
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
                {project.remote && onConfigureProject && <button disabled={disabled} onClick={() => { toggle(""); onConfigureProject(project); }}><Plug size={13} />配置远端项目</button>}
                {!project.remote && onOpenDirectory && <button disabled={disabled} onClick={() => { toggle(""); onOpenDirectory(project); }}><FolderOpen size={13} />打开项目目录</button>}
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
