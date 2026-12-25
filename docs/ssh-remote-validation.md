# SSH 远端会话验证记录

本记录对应支持远端项目控制台、权限矩阵和 Windows OpenSSH 输出清理的版本。

## 已实现

- 从本机 `~/.ssh/config` 读取命名 Host，并通过 OpenSSH 连接。
- 远端项目根目录、当前工作目录和 `..` 越界检查。
- 远端任务控制台，可执行经过 token 解析的项目命令并显示退出码、标准输出、错误输出和耗时。
- 远端文本写入，限制为 512 KiB，并受权限与项目根目录约束。
- 只读、读写、完全权限分别控制命令类型和文件写入。
- 拒绝 shell 链接、重定向、表达式插值、控制字符和不完整引号。
- Windows OpenSSH 的 PowerShell CLIXML 传输记录不会泄漏到界面，也不会破坏 JSON 结果。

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
- SHA-256：`898CBFBBCFCBBDC1E12B953A71ADE093A1A8E30D70DB7FD89C38D45ECFE3518C`

## 当前边界

远端控制台已经可以在选定的 SSH 项目中直接执行命令和写入文件。选择「复制到本地」仍然是独立流程，使用受控 `scp -r` 后由本地协作调度器执行。远端 CLI、依赖和模型凭据需要用户预先在 AYA 或 405 上配置，应用不会自动上传本机密钥或供应商凭据。
