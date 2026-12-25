# SSH 远端会话验证记录

本记录对应支持持久远端项目会话、权限矩阵、无窗口 SSH 子进程和 Windows OpenSSH 输出清理的版本。

## 已实现

- 默认从本机 `~/.ssh/config` 读取命名 Host，并支持项目专用 SSH 配置文件路径和配置内容编辑。选定配置会通过 `ssh -F` 传给 OpenSSH，项目会保存配置文件路径。
- 远端项目根目录、当前工作目录和 `..` 越界检查。
- 远端项目可直接保存在最近会话中，不创建本地副本。远端任务控制台可执行经过 token 解析的项目命令并显示退出码、标准输出、错误输出和耗时。
- 远端文本写入，限制为 512 KiB，并受权限与项目根目录约束。写入区域在界面中默认折叠为高级操作。
- 远端会话恢复项目模型池和主控对话。每次主控请求都可以重新勾选参与成员，目录清单、预览文本和最近命令结果会作为公开上下文发送给本地主控。
- 远端项目提供本地 Agent 执行和远端 Agent 执行两个项目级选项。右侧模型池可以独立显隐，项目工具可以折叠，左侧项目菜单支持配置远端项目；非 SSH 项目支持打开本地项目目录。
- 远端项目设置可保存远端 CLI 命令、模型 ID 和只读模型目录命令。配置供应商界面也提供 SSH 远端执行位置、SSH 测试、CLI 测试和模型目录读取。`{model}` 占位符会替换为当前模型 ID。选择远端 Agent 执行时，主控仍在本机，成员提示会通过 SSH 发送给配置的 CLI，返回内容进入当前会话。
- 只读、读写、完全权限分别控制命令类型和文件写入。
- 拒绝 shell 链接、重定向、表达式插值、控制字符和不完整引号。
- Windows OpenSSH 的 PowerShell CLIXML 传输记录不会泄漏到界面，也不会破坏 JSON 结果。SSH 子进程使用 `CREATE_NO_WINDOW`，目录浏览不弹出 cmd 窗口。
- Python 与 PowerShell 结构化输出显式使用 UTF-8，避免 Windows 远端中文文件名按本地代码页解码后出现乱码。

## AYA 与 405 实测

使用 `AGENTSCHAT_SSH_LIVE=1` 运行被标记为 ignored 的 live test，两个 Host 均通过以下流程：

1. PowerShell 结构化输出探针。
2. 只读 `pwd` 命令并检查远端当前目录。
3. 只读 `echo AgentsChat-remote-exec-ok` 命令。
4. 只读权限拒绝 `npm test`。
5. 写入唯一临时文本文件，读取内容并清理文件。

测试命令如下。

```powershell
$env:AGENTSCHAT_SSH_LIVE = "1"
cargo test --manifest-path src-tauri/Cargo.toml --features custom-protocol `
  remote::tests::live_aya_and_405_can_run_read_only_commands -- --ignored --nocapture
```

结果为 `1 passed`。文件写入步骤使用测试进程号生成临时文件名，测试完成后删除。

## 构建产物

使用仓库规定的命令构建无安装包 EXE。

```powershell
npm run tauri -- build --no-bundle
```

- 文件：`src-tauri/target/release/AgentsChat.exe`
- SHA-256：`E696C7CB2AE79E3D3A7605121D9FC2EB67915289AB569EF173C1EAA019662BBE`

## 当前边界

远端会话已经可以在选定的 SSH 项目中直接执行命令和写入文件，项目状态会保存在最近会话。选择「下载副本」仍然是独立流程，使用受控 `scp -r` 后才创建本地项目。远端 CLI、依赖和模型凭据仍需要用户预先在远端配置，应用不会自动上传本机密钥或供应商凭据。远端 Agent 执行采用用户配置的命令模板，应用不会假设不同 CLI 的参数格式。远端 Agent 需要读写或完全权限，选用只读项目时会返回权限提示并保留失败信息给主控。
