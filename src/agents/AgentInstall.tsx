import { useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { useConfirm } from "./ConfirmSheet";
import {
  ArrowsClockwise,
  ArrowSquareOut,
  Copy,
  DownloadSimple,
} from "@phosphor-icons/react";
import { labels, type Client } from "./engines";
import { type Inventory } from "./inventory";
import installers from "./installers.json";

type Recipe = {
  version: string;
  package?: string;
  docs: string;
  manual?: string;
  note?: string;
};
const recipes: Record<Client, Recipe> = installers;

// Manual instructions are selectable text only. The native installer has no
// command-string argument and never evaluates the PowerShell shown here.
function instructions(client: Client) {
  const spec = recipes[client];
  if (spec.package)
    return (
      "npm install -g " +
      spec.package +
      "@" +
      spec.version +
      (client === "pi" ? " --ignore-scripts" : "")
    );
  if (client === "cursor") {
    const { url, digest, version } = installers.cursor;
    return [
      "$dir = Join-Path $env:TEMP ([guid]::NewGuid().ToString())",
      "New-Item -ItemType Directory -Path $dir | Out-Null",
      "$zip = Join-Path $dir 'cursor-agent.zip'",
      "Invoke-WebRequest -UseBasicParsing '" + url + "' -OutFile $zip",
      "if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne '" +
        digest +
        "') { throw 'SHA256 verification failed' }",
      "Expand-Archive $zip -DestinationPath $dir",
      "$versions = Join-Path $env:LOCALAPPDATA 'cursor-agent\\versions'",
      "New-Item -ItemType Directory -Force -Path $versions | Out-Null",
      "$dest = Join-Path $versions '" + version + "'",
      "if (Test-Path $dest) { throw 'Already installed' }",
      "Move-Item -LiteralPath (Join-Path $dir 'dist-package') -Destination $dest",
      "& (Join-Path $dest 'node.exe') (Join-Path $dest 'index.js') --version",
    ].join("\n");
  }
  if (client === "zcode") {
    const rev = installers.zcode.url.split("/").pop();
    return [
      "$dir = Join-Path $env:TEMP ([guid]::NewGuid().ToString())",
      "$dest = Join-Path $env:LOCALAPPDATA 'AgentsChat\\runtimes\\zcode'",
      "if (Test-Path $dest) { throw 'Already installed' }",
      "git clone --filter=blob:none --no-checkout https://github.com/zai-org/ZCode.git $dir",
      "if ($LASTEXITCODE) { throw 'Clone failed' }",
      "Push-Location $dir",
      "try {",
      "  git checkout --detach " + rev,
      "  if ($LASTEXITCODE) { throw 'Checkout failed' }",
      "  pnpm --filter @zcode/cli... install --frozen-lockfile",
      "  if ($LASTEXITCODE) { throw 'Install failed' }",
      "  pnpm --filter @zcode/cli... run build",
      "  if ($LASTEXITCODE) { throw 'Build failed' }",
      "  node apps/zcode-cli/packages/cli/dist/zcode.cjs --version",
      "  if ($LASTEXITCODE) { throw 'Version check failed' }",
      "  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null",
      "  Copy-Item -Recurse -LiteralPath apps/zcode-cli/packages/cli/dist -Destination $dest",
      "  Copy-Item -LiteralPath 'LICENSE','NOTICE.md' -Destination $dest",
      "} finally { Pop-Location }",
    ].join("\n");
  }
  return spec.manual || "";
}
export function AgentInstall({
  client,
  missing,
  inventory,
  busy,
  lock,
  done,
}: {
  client: Client;
  missing: boolean;
  inventory: Inventory;
  busy: boolean;
  lock: (v: boolean) => void;
  done: (message: string, status: "ok" | "error" | "cancelled") => void;
}) {
  const spec = recipes[client];
  const manual = instructions(client);
  const [copied, copy] = useState(false);
  const [progress, update] = useState("");
  const [stopping, stop] = useState(false);
  const [warning, warn] = useState("");
  const [rechecking, check] = useState(false);
  const { confirm: confirmDialog, modal: confirmModal } = useConfirm();
  const active = !!progress;
  if (!missing && !active) return null;
  const source = spec.package
    ? "npm · " + spec.package
    : client === "vibe"
      ? "PyPI · mistral-vibe"
      : client === "zcode"
        ? "GitHub · zai-org/ZCode"
        : new URL((installers[client] as { url: string }).url).hostname;
  const install = async () => {
    if (busy || active || inventory.checking) return;
    const confirmed = await confirmDialog({
      title: "安装 " + labels[client],
      lines: [
        "安装 " + labels[client] + "（" + spec.version + "）？",
        "来源  " + source,
        "安装到当前用户的 %LOCALAPPDATA%\\AgentsChat\\runtimes\\managed，不修改系统 PATH。",
        spec.package || client === "zcode"
          ? "将按需下载独立 Node.js，安装过程可能运行第三方包脚本。"
          : "将下载并校验第三方安装包，运行安装所需工具。",
        spec.note || "",
        "安装后会复检客户端、登录和代理，不会自动登录或发送对话。",
      ].filter(Boolean),
      confirmLabel: "确认安装",
      cancelLabel: "取消",
    });
    if (!confirmed) return;
    lock(true);
    update("正在检查本机环境");
    warn("");
    stop(false);
    try {
      const progress = new Channel<string>();
      progress.onmessage = (message) => update(message);
      const installed = await invoke<boolean>("install_agent", {
        engine: client,
        progress,
      });
      check(true);
      update("正在复检版本、登录与代理");
      const report = await inventory.refresh(client);
      const failed =
        !report || ["error", "missing", "scanning"].includes(report.status);
      const headline = installed ? "已安装 " : "已检测到 ";
      done(
        headline +
          labels[client] +
          (failed
            ? "，复检未通过。请检查依赖后重新检测。"
            : (report.version ? " " + report.version : "") +
              "。" +
              (report.status === "login"
                ? "本机账号需要登录，也可检查代理。"
                : "已复检登录与代理，可选择模型测试。")),
        failed ? "error" : "ok",
      );
    } catch (e) {
      const msg = String(e);
      if (msg.includes("已取消"))
        done("已取消安装 " + labels[client] + "。", "cancelled");
      else warn(msg);
    } finally {
      lock(false);
      update("");
      stop(false);
      check(false);
    }
  };
  return (
    <div className="cli-install" aria-label={"安装 " + labels[client]}>
      <div className="install-heading">
        <div>
          <b>安装 {labels[client]}</b>
          <small>
            {source} · {spec.version}
          </small>
        </div>
        {active ? (
          <button
            className="install-cancel"
            disabled={stopping || rechecking}
            onClick={async () => {
              stop(true);
              try {
                await invoke("cancel_agent_install", { engine: client });
              } catch {
                warn("未能取消安装，请重试。");
                stop(false);
              }
            }}
          >
            {stopping ? "正在取消…" : rechecking ? "复检中…" : "取消安装"}
          </button>
        ) : (
          <button
            className="install-auto"
            title={
              inventory.checking
                ? "正在检查环境，完成后即可安装"
                : "安装到当前用户的 AgentsChat 目录"
            }
            disabled={busy || inventory.checking}
            onClick={() => void install()}
          >
            <DownloadSimple size={16} />
            {inventory.checking ? "正在检查环境…" : "自动安装"}
          </button>
        )}
      </div>
      {active ? (
        <div role="status" className="install-stage">
          <ArrowsClockwise className="turn" size={16} />
          {stopping ? "正在取消并清理临时文件…" : progress}
        </div>
      ) : (
        <small>
          仅安装到当前用户的 AgentsChat 目录，完成后自动复检。{spec.note}
        </small>
      )}
      <div className="manual-heading">
        <span>手动安装 · PowerShell</span>
        <button
          title={spec.docs}
          onClick={async () => {
            try {
              await invoke("agent_install_docs", { engine: client });
            } catch {
              warn("请在浏览器中打开 " + spec.docs);
            }
          }}
        >
          安装说明 <ArrowSquareOut size={13} />
        </button>
      </div>
      <div className="install-command">
        <pre>
          <code>{manual}</code>
        </pre>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(manual);
              copy(true);
              warn("");
            } catch {
              warn("复制失败，请手动选中命令复制。");
            }
          }}
        >
          <Copy size={14} />
          {copied ? "已复制" : "复制命令"}
        </button>
      </div>
      <small>
        {spec.package
          ? "手动安装建议使用 Node.js 24.24.0 和 npm，会写入 npm 全局目录。"
          : client === "zcode"
            ? "手动构建需要 Git、Node.js 24.14.0 和 pnpm 10.33.2。"
            : manual.includes("| iex")
              ? "手动命令会执行厂商远程脚本，运行前请核对来源。"
              : ""}
        手动完成后请点「重新检测」。
      </small>
      {warning && <div role="alert">{warning}</div>}
      {confirmModal}
    </div>
  );
}
