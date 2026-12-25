//! Only compiled-in Windows x64 recipes can be invoked. The webview passes
//! a client id, never a command line, package, download URL or destination.
use super::{
    discovery,
    process::{self, Program},
};
use serde::Deserialize;
use sha2::{Digest, Sha256, Sha512};
use std::{
    collections::BTreeMap,
    env,
    fs::{self, File},
    io::{self, Write},
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::ipc::Channel;

const RECIPES: &str = include_str!("../../../src/agents/installers.json");
const NODE: (&str, &str) = (
    "https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip",
    "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
);
const UV: (&str, &str) = (
    "https://files.pythonhosted.org/packages/bf/58/06a44d31faa6c149eb8ff52b5f8788a1a7ab49a99600d648c49c96d0f53d/uv-0.14.0-py3-none-win_amd64.whl",
    "bf2aa77b0798ddc74520593c4a89f37deca603761eec08a792587a934f42ecb3",
);
const IO_ERROR: &str = "无法写入安装目录，请检查剩余磁盘空间和用户目录权限。";
const BAD_ARCHIVE: &str = "安装包格式或内容不符合预期，已停止安装。";
const VERIFY_ERROR: &str = "未通过版本检查，已放弃本次安装。请核对依赖或使用手动命令。";
const BAD_HASH: &str = "下载文件校验不一致，已停止安装。请检查网络或更新 AgentsChat。";
const MAX_DOWNLOAD: u64 = 768 * 1024 * 1024;
const MAX_EXPANDED: u64 = 3 * 1024 * 1024 * 1024;

#[derive(Deserialize)]
struct Recipe {
    launch: String,
    docs: String,
    version: String,
    package: Option<String>,
    url: Option<String>,
    digest: Option<String>,
}
fn recipe(engine: &str) -> Result<Recipe, String> {
    if !discovery::ENGINES.contains(&engine) {
        return Err("不支持此客户端".into());
    }
    serde_json::from_str::<BTreeMap<String, Recipe>>(RECIPES)
        .map_err(|_| "无法读取内置安装清单")?
        .remove(engine)
        .ok_or_else(|| "缺少内置安装说明".into())
}

struct Job {
    engine: String,
    stop: AtomicBool,
    progress: Option<Channel<String>>,
}
static CURRENT: Mutex<Option<Arc<Job>>> = Mutex::new(None);
struct Lease(Arc<Job>);
impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut current) = CURRENT.lock() {
            *current = None;
        }
    }
}
impl Job {
    fn start(engine: String, progress: Option<Channel<String>>) -> Result<Lease, String> {
        let mut current = CURRENT.lock().map_err(|_| "安装状态异常，请重启应用。")?;
        if current.is_some() {
            return Err("已有安装正在进行，请稍后再试。".into());
        }
        let job = Arc::new(Self {
            engine,
            stop: AtomicBool::new(false),
            progress,
        });
        *current = Some(Arc::clone(&job));
        Ok(Lease(job))
    }
    fn check(&self) -> Result<(), String> {
        if self.stop.load(Ordering::Acquire) {
            Err("安装已取消。".into())
        } else {
            Ok(())
        }
    }
    fn report(&self, message: impl Into<String>) {
        let message = message.into();
        #[cfg(test)]
        eprintln!("{}: {message}", self.engine);
        if let Some(channel) = &self.progress {
            let _ = channel.send(message);
        }
    }
    fn run(&self, cmd: &mut Command, temp: &Path, secs: u64, hint: &str) -> Result<(), String> {
        self.check()?;
        let output = process::run_cancellable(cmd, temp, None, secs, &self.stop);
        self.check()?;
        let output = output.map_err(|_| format!("{hint} 请检查进程权限或网络超时。"))?;
        if output.success {
            return Ok(());
        }
        // npm, uv and other child processes may log local paths and proxy
        // credentials. Send only allowlisted diagnostics to the UI.
        let diagnostic = format!("{} {}", output.err, output.out).to_ascii_lowercase();
        #[cfg(test)]
        if self.engine == "zcode" {
            for text in diagnostic
                .lines()
                .filter(|s| {
                    s.contains("error ts") || s.contains("err_pnpm_") || s.contains("build: error")
                })
                .take(6)
            {
                eprintln!(
                    "ZCode build diagnostic: {}",
                    text.chars().take(180).collect::<String>()
                );
            }
        }
        let detail = if diagnostic.contains("enospc") || diagnostic.contains("os error 112") {
            "磁盘空间不足。"
        } else if diagnostic.contains("eperm") || diagnostic.contains("eacces") {
            "请检查目录权限和文件占用。"
        } else if [
            "enotfound",
            "econn",
            "timeout",
            "network",
            "certificate",
            "etimedout",
            "fetch failed",
            "failed to download",
        ]
        .iter()
        .any(|s| diagnostic.contains(s))
        {
            "请检查网络、证书或系统代理。"
        } else if diagnostic.contains("e404") || diagnostic.contains("etarget") {
            "相应版本暂不可用。"
        } else {
            ""
        };
        Err(format!("{hint}{detail}"))
    }
    fn download(&self, asset: (&str, &str), file: &Path, label: &str) -> Result<(), String> {
        self.check()?;
        let (url, digest) = asset;
        if !url.starts_with("https://") || !matches!(digest.len(), 64 | 128) {
            return Err(BAD_ARCHIVE.into());
        }
        self.report(format!("正在下载 {label}"));
        // Called on Tauri's blocking pool so archive and installer work never
        // blocks the webview or a runtime worker.
        let transfer = async {
            let client = reqwest::Client::builder()
                .https_only(true)
                .connect_timeout(Duration::from_secs(20))
                .timeout(Duration::from_secs(900))
                .user_agent("AgentsChat CLI installer")
                .build()
                .map_err(|_| "无法初始化下载服务。")?;
            let network = format!("{label} 下载失败。请检查网络或系统代理后重试。");
            let mut response = client.get(url).send().await.map_err(|_| network.clone())?;
            if !response.status().is_success() {
                return Err(format!(
                    "{label} 下载失败（HTTP {}），请稍后重试。",
                    response.status().as_u16()
                ));
            }
            let total = response.content_length().unwrap_or(0);
            if total > MAX_DOWNLOAD {
                return Err(BAD_ARCHIVE.into());
            }
            let mut target = File::create_new(file).map_err(|_| IO_ERROR)?;
            let mut sha256 = Sha256::new();
            let mut sha512 = Sha512::new();
            let mut received = 0u64;
            let mut last = 0u64;
            loop {
                self.check()?;
                let next = tokio::time::timeout(Duration::from_secs(40), response.chunk())
                    .await
                    .map_err(|_| network.clone())?
                    .map_err(|_| network.clone())?;
                let Some(chunk) = next else { break };
                received += chunk.len() as u64;
                if received > MAX_DOWNLOAD {
                    return Err(BAD_ARCHIVE.into());
                }
                if digest.len() == 64 {
                    sha256.update(&chunk)
                } else {
                    sha512.update(&chunk)
                }
                target.write_all(&chunk).map_err(|_| IO_ERROR)?;
                if received - last >= 3 * 1024 * 1024 {
                    let mb = received / 1024 / 1024;
                    let size = if total > 0 {
                        format!("{mb} / {} MB", total.div_ceil(1024 * 1024))
                    } else {
                        format!("{mb} MB")
                    };
                    self.report(format!("正在下载 {label} · {size}"));
                    last = received;
                }
            }
            self.check()?;
            let actual = if digest.len() == 64 {
                format!("{:x}", sha256.finalize())
            } else {
                format!("{:x}", sha512.finalize())
            };
            if actual != digest {
                return Err(BAD_HASH.into());
            }
            Ok(())
        };
        tokio::runtime::Handle::current().block_on(async {
            tokio::select! {
                reply=transfer => reply,
                _=async {
                    while !self.stop.load(Ordering::Acquire){
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                } => self.check(),
            }
        })
    }
}

fn safe_child(root: &Path, name: &Path) -> Result<PathBuf, String> {
    if name.as_os_str().is_empty()
        || name.to_string_lossy().contains(':')
        || !name
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return Err(BAD_ARCHIVE.into());
    }
    Ok(root.join(name))
}
fn unpack_file(
    path: &Path,
    reader: &mut impl io::Read,
    size: u64,
    space: &mut u64,
) -> Result<(), String> {
    *space = space.checked_sub(size).ok_or(BAD_ARCHIVE)?;
    fs::create_dir_all(path.parent().ok_or(BAD_ARCHIVE)?).map_err(|_| IO_ERROR)?;
    let mut out = File::create_new(path).map_err(|_| IO_ERROR)?;
    if io::copy(reader, &mut out).map_err(|_| BAD_ARCHIVE)? != size {
        return Err(BAD_ARCHIVE.into());
    }
    Ok(())
}
impl Job {
    fn unzip(&self, source: &Path, root: &Path, strip_root: bool) -> Result<(), String> {
        self.report("正在解压已校验的文件");
        let mut zip = zip::ZipArchive::new(File::open(source).map_err(|_| IO_ERROR)?)
            .map_err(|_| BAD_ARCHIVE)?;
        let mut space = MAX_EXPANDED;
        for i in 0..zip.len() {
            self.check()?;
            let mut entry = zip.by_index(i).map_err(|_| BAD_ARCHIVE)?;
            if entry.is_symlink() {
                return Err(BAD_ARCHIVE.into());
            }
            if entry.is_dir() {
                continue;
            }
            let name = entry.enclosed_name().ok_or(BAD_ARCHIVE)?;
            let name = if strip_root {
                name.components().skip(1).collect::<PathBuf>()
            } else {
                name
            };
            let path = safe_child(root, &name)?;
            let size = entry.size();
            unpack_file(&path, &mut entry, size, &mut space)?;
        }
        Ok(())
    }
    fn untar(&self, source: &Path, root: &Path) -> Result<(), String> {
        self.report("正在解压已校验的文件");
        // Perplexity publishes a gzip stream even though the filename is bundle.tar.
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(
            File::open(source).map_err(|_| IO_ERROR)?,
        ));
        let mut space = MAX_EXPANDED;
        for item in tar.entries().map_err(|_| BAD_ARCHIVE)? {
            self.check()?;
            let mut entry = item.map_err(|_| BAD_ARCHIVE)?;
            if entry.header().entry_type().is_dir() {
                continue;
            }
            if !entry.header().entry_type().is_file() {
                return Err(BAD_ARCHIVE.into());
            }
            let path = safe_child(root, &entry.path().map_err(|_| BAD_ARCHIVE)?)?;
            let size = entry.size();
            unpack_file(&path, &mut entry, size, &mut space)?;
        }
        Ok(())
    }
}

fn command(exe: &Path, cwd: &Path, home: &Path) -> Result<Command, String> {
    let mut cmd = Program {
        entry: exe.to_owned(),
        host: None,
    }
    .command(cwd);
    process::isolated(&mut cmd, home)?;
    if let Some(dir) = exe.parent() {
        let paths = env::var_os("PATH").unwrap_or_default();
        let path = env::join_paths(
            std::iter::once(dir.to_owned())
                .chain(env::split_paths(&paths).filter(|p| p.is_absolute())),
        )
        .map_err(|_| "无法设置安装环境")?;
        cmd.env("PATH", path);
    }
    // No project .npmrc, user auth tokens, NODE_OPTIONS or lifecycle
    // environment from the app are forwarded to installation processes.
    cmd.env("NPM_CONFIG_USERCONFIG", home.join(".npmrc"))
        .env("NPM_CONFIG_CACHE", home.join("npm-cache"))
        .env("NPM_CONFIG_REGISTRY", "https://registry.npmjs.org/")
        .env("NPM_CONFIG_AUDIT", "false")
        .env("NPM_CONFIG_FUND", "false")
        .env("NPM_CONFIG_UPDATE_NOTIFIER", "false")
        .env("CI", "true")
        .env("GIT_TERMINAL_PROMPT", "0");
    Ok(cmd)
}

struct Setup<'a> {
    job: &'a Job,
    runtime: &'a Path,
    temp: &'a Path,
    payload: PathBuf,
    home: PathBuf,
}
impl Setup<'_> {
    fn prepare_node(&self) -> Result<PathBuf, String> {
        let node = self.runtime.join(discovery::MANAGED_NODE);
        let dir = node.parent().ok_or(IO_ERROR)?;
        if !dir.exists() {
            let zip = self.temp.join("node.zip");
            self.job.download(NODE, &zip, "Node.js 24.24.0")?;
            let staging = self.temp.join("node");
            self.job.unzip(&zip, &staging, true)?;
            self.job.run(
                command(&staging.join("node.exe"), self.temp, &self.home)?.arg("--version"),
                self.temp,
                30,
                "Node.js 无法启动。",
            )?;
            fs::rename(&staging, dir)
                .map_err(|_| "无法保存专用 Node.js，请检查是否有另一个安装在运行。")?;
        }
        if !node.is_file() || !dir.join("node_modules/npm/bin/npm-cli.js").is_file() {
            return Err("专用 Node.js 不完整，请检查 AgentsChat 的 runtimes/managed 目录。".into());
        }
        Ok(node)
    }
    fn npm(
        &self,
        node: &Path,
        target: &Path,
        package: &str,
        ignore_scripts: bool,
    ) -> Result<(), String> {
        self.job.report(format!("正在安装 {package}"));
        let mut cmd = command(node, self.temp, &self.home)?;
        cmd.arg(node.with_file_name("node_modules/npm/bin/npm-cli.js"))
            .args(["install", "--prefix"])
            .arg(target)
            .args([
                "--no-package-lock",
                "--include=optional",
                "--fetch-retries=2",
                "--loglevel=error",
            ]);
        if ignore_scripts {
            cmd.arg("--ignore-scripts");
        }
        cmd.arg(package);
        self.job.run(
            &mut cmd,
            self.temp,
            900,
            "npm 安装失败，请检查 npm 源和依赖。",
        )
    }
    fn zcode(&self, archive: &Path) -> Result<(), String> {
        let node = self.prepare_node()?;
        let tools = self.temp.join("tools");
        self.npm(&node, &tools, "pnpm@10.33.2", true)?;
        let source = self.temp.join("z");
        self.job.unzip(archive, &source, true)?;
        let pnpm = tools.join("node_modules/pnpm/bin/pnpm.cjs");
        self.job.report("正在准备 ZCode 构建依赖");
        for args in [["install", "--frozen-lockfile"], ["run", "build"]] {
            if args[0] == "run" {
                self.job.report("正在编译 ZCode CLI")
            }
            let mut cmd = command(&node, &source, &self.home)?;
            // Keep nested pnpm scripts on the same pinned toolchain and
            // preserve the hoisted layout required by the upstream .npmrc.
            let bin = tools.join("node_modules/.bin");
            let paths = env::var_os("PATH").unwrap_or_default();
            let path = env::join_paths(
                [node.parent().ok_or(IO_ERROR)?.to_owned(), bin]
                    .into_iter()
                    .chain(env::split_paths(&paths).filter(|p| p.is_absolute())),
            )
            .map_err(|_| IO_ERROR)?;
            cmd.env("PATH", path)
                .env("HUSKY", "0")
                .arg(&pnpm)
                .args(["--filter", "@zcode/cli..."])
                .args(args);
            self.job.run(
                &mut cmd,
                self.temp,
                1200,
                "ZCode 构建失败，请检查 Git、网络和磁盘空间。",
            )?;
        }
        let dist = source.join("apps/zcode-cli/packages/cli/dist");
        for name in ["zcode.cjs", "provider", "THIRD-PARTY-NOTICES.md"] {
            fs::rename(dist.join(name), self.payload.join(name))
                .map_err(|_| "ZCode 构建文件不完整。")?;
        }
        for name in ["LICENSE", "NOTICE.md"] {
            fs::copy(source.join(name), self.payload.join(name))
                .map_err(|_| "找不到 ZCode 源码许可声明。")?;
        }
        Ok(())
    }
    fn vibe(&self, version: &str) -> Result<(), String> {
        let whl = self.temp.join("uv.whl");
        self.job.download(UV, &whl, "uv")?;
        let tools = self.temp.join("tools");
        self.job.unzip(&whl, &tools, false)?;
        let exe = tools.join("uv-0.14.0.data/scripts/uv.exe");
        let uv = || -> Result<Command, String> {
            let mut cmd = command(&exe, self.temp, &self.home)?;
            cmd.env("UV_PYTHON_INSTALL_DIR", self.runtime.join("python"))
                .env("UV_NO_PROGRESS", "1")
                .env("UV_PYTHON_PREFERENCE", "only-managed")
                .arg("--no-config");
            Ok(cmd)
        };
        self.job.report("正在准备独立 Python 3.14 环境");
        self.job.run(
            uv()?
                .args(["venv", "--relocatable", "--python", "3.14"])
                .arg(&self.payload),
            self.temp,
            900,
            "无法准备 Python 运行环境。",
        )?;
        self.job.report("正在安装 Mistral Vibe 及依赖");
        self.job.run(
            uv()?
                .args(["pip", "install", "--python"])
                .arg(self.payload.join("Scripts/python.exe"))
                .arg(format!("mistral-vibe=={version}")),
            self.temp,
            1200,
            "Mistral Vibe 安装失败。",
        )
    }

    fn kiro(&self, msi: &Path) -> Result<(), String> {
        self.job.report("正在提取 Kiro CLI");
        let exe = env::var_os("SystemRoot")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or("找不到 Windows 系统目录。")?
            .join("System32/msiexec.exe");
        let root = self.temp.join("kiro");
        let mut target = std::ffi::OsString::from("TARGETDIR=");
        target.push(&root);
        // Administrative extraction into a fresh staging folder, no /i or global PATH change.
        let mut cmd = Program {
            entry: exe,
            host: None,
        }
        .command(self.temp);
        cmd.arg("/a")
            .arg(msi)
            .args(["/qn", "/norestart"])
            .arg(target);
        self.job.run(
            &mut cmd,
            self.temp,
            450,
            "无法提取 Kiro CLI，请检查 Windows Installer 权限。",
        )?;
        fn find(folder: &Path, level: usize) -> Option<PathBuf> {
            let file = folder.join("kiro-cli.exe");
            if file.is_file() {
                return Some(file);
            }
            if level == 0 {
                return None;
            }
            fs::read_dir(folder)
                .ok()?
                .flatten()
                .filter(|f| f.file_type().is_ok_and(|t| t.is_dir()))
                .find_map(|f| find(&f.path(), level - 1))
        }
        fs::rename(
            find(&root, 6).ok_or(BAD_ARCHIVE)?,
            self.payload.join("kiro-cli.exe"),
        )
        .map_err(|_| IO_ERROR)?;
        Ok(())
    }
    fn install(&self, spec: &Recipe) -> Result<(), String> {
        let engine = self.job.engine.as_str();
        if let Some(package) = spec.package.as_deref() {
            let node = self.prepare_node()?;
            return self.npm(
                &node,
                &self.payload,
                &format!("{package}@{}", spec.version),
                engine == "pi",
            );
        }
        if engine == "vibe" {
            return self.vibe(&spec.version);
        }
        let asset = (
            spec.url.as_deref().ok_or(BAD_ARCHIVE)?,
            spec.digest.as_deref().ok_or(BAD_ARCHIVE)?,
        );
        let file = self.temp.join(if engine == "kiro" {
            "package.msi"
        } else {
            "download"
        });
        self.job
            .download(asset, &file, &format!("{} {}", engine, spec.version))?;
        match engine {
            "antigravity" => {
                fs::rename(file, self.payload.join("agy.exe")).map_err(|_| IO_ERROR.into())
            }
            "cursor" | "trae" => self.job.unzip(&file, &self.payload, false),
            "perplexity" => self.job.untar(&file, &self.payload),
            "kiro" => self.kiro(&file),
            "zcode" => self.zcode(&file),
            _ => Err("不支持此安装方式。".into()),
        }
    }
}
impl Job {
    fn install_into(&self, runtime: &Path, spec: &Recipe) -> Result<(), String> {
        let dest = runtime.join(&self.engine);
        if dest.try_exists().map_err(|_| IO_ERROR)? {
            return Err(
                "专用目录已有文件，未覆盖。请重新检测或检查 runtimes/managed 目录。".into(),
            );
        }
        self.check()?;
        fs::create_dir_all(runtime).map_err(|_| IO_ERROR)?;
        let staging = tempfile::Builder::new()
            .prefix("ac-")
            .tempdir_in(runtime)
            .map_err(|_| IO_ERROR)?;
        let temp = staging.path();
        let payload = temp.join("app");
        let home = temp.join("home");
        fs::create_dir(&home).map_err(|_| IO_ERROR)?;
        fs::create_dir(&payload).map_err(|_| IO_ERROR)?;
        let setup = Setup {
            job: self,
            runtime,
            temp,
            payload,
            home,
        };
        setup.install(spec)?;
        self.check()?;
        self.report("正在检查 CLI 入口和版本");
        let prog = discovery::managed_program(&self.engine, &setup.payload, runtime)
            .ok_or("安装包中未找到可启动的 CLI 入口，请检查版本。")?;
        let mut version = prog.command(temp);
        process::isolated(&mut version, &setup.home)?;
        self.run(version.arg("--version"), temp, 60, VERIFY_ERROR)?;
        self.check()?;
        // Windows may still hold handles to an image or helper for a few
        // seconds after --version exits. Publish only a complete directory.
        for attempt in 0..=60 {
            self.check()?;
            if dest.try_exists().map_err(|_| IO_ERROR)? {
                return Err("安装目录已存在，未覆盖。请重新检测。".into());
            }
            match fs::rename(&setup.payload, &dest) {
                Ok(()) => break,
                Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 33)) && attempt < 60 => {
                    if attempt == 0 {
                        self.report("正在等待客户端释放临时文件");
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                Err(_) => return Err("无法保存已安装的客户端，请检查目录权限和文件占用。".into()),
            }
        }
        self.report("已安装，正在清理临时文件");
        Ok(())
    }
}

// Show a short command in the UI even when a managed launcher is not on PATH.
// Never accept executable names, arguments or working directories from the webview.
#[tauri::command]
pub async fn open_agent_console(engine: String) -> Result<(), String> {
    let spec = recipe(&engine)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let prog = discovery::resolve(&engine).ok_or("未找到客户端，请先安装并重新检测。")?;
        let cwd = dirs::data_local_dir()
            .ok_or(IO_ERROR)?
            .join("AgentsChat/terminal")
            .join(&engine);
        fs::create_dir_all(&cwd).map_err(|_| IO_ERROR)?;
        let mut cmd = discovery::command(&engine, &prog, &cwd);
        // Replace the hidden console flag used for background probes. No shell is involved.
        cmd.creation_flags(0x0000_0010)
            .env_remove("NO_COLOR")
            .args(spec.launch.split_ascii_whitespace().skip(1));
        if engine == "cursor" {
            cmd.env("CURSOR_INVOKED_AS", "cursor-agent");
        }
        let mut child = cmd
            .spawn()
            .map_err(|_| "无法启动客户端。请重新检测或复制短命令在终端运行。")?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = spec;
        Err("请复制命令到终端执行。".into())
    }
}

#[tauri::command]
pub fn agent_install_docs(engine: String) -> Result<(), String> {
    let url = recipe(&engine)?.docs;
    if !url.starts_with("https://") {
        return Err("安装说明链接无效".into());
    }
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|_| "无法打开安装说明".into())
}

#[tauri::command]
pub async fn install_agent(engine: String, progress: Channel<String>) -> Result<bool, String> {
    let spec = recipe(&engine)?;
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("自动安装仅适用于 Windows x64。".into());
    }
    let lease = Job::start(engine, Some(progress))?;
    tauri::async_runtime::spawn_blocking(move || {
        let job = &lease.0;
        if discovery::resolve(&job.engine).is_some() {
            return Ok(false);
        }
        let key = format!("AGENTSCHAT_{}_CLI", job.engine.to_ascii_uppercase());
        if env::var_os(&key).is_some() {
            return Err(format!("请先检查或移除无效的 {key} 路径覆盖，再重新检测。"));
        }
        let root = discovery::private_dir().ok_or(IO_ERROR)?.join("managed");
        job.install_into(&root, &spec)?;
        Ok(true)
    })
    .await
    .map_err(|_| "本次安装未完成，请重试。")?
}
#[tauri::command]
pub fn cancel_agent_install(engine: String) -> Result<(), String> {
    let current = CURRENT.lock().map_err(|_| "无法读取安装状态")?;
    if let Some(job) = current.as_ref().filter(|job| job.engine == engine) {
        job.stop.store(true, Ordering::Release);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_recipes_cover_exactly_the_cli_catalog() {
        let catalog: BTreeMap<String, Recipe> = serde_json::from_str(RECIPES).unwrap();
        assert_eq!(catalog.len(), discovery::ENGINES.len());
        for engine in discovery::ENGINES {
            let release = recipe(engine).unwrap();
            assert!(!release.version.is_empty());
            let mut launch = release.launch.split_ascii_whitespace();
            let name = launch.next().unwrap();
            assert!(name.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'));
            let args: Vec<_> = launch.collect();
            assert!(matches!(
                args.as_slice(),
                [] | ["login"] | ["auth", "login"] | ["web"]
            ));
            if engine == "antigravity" {
                assert_eq!(release.launch, "agy login");
            }
            if engine == "codex" {
                assert_eq!(release.launch, "codex login");
            }
            assert!(release.docs.starts_with("https://"));
            if let Some(pkg) = release.package {
                assert!(!pkg.starts_with('-') && !pkg.contains("://"));
                assert!(pkg
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"@-_/".contains(&c)));
            } else if engine != "vibe" {
                assert!(release.url.unwrap().starts_with("https://"));
                let digest = release.digest.unwrap();
                assert!(
                    matches!(digest.len(), 64 | 128)
                        && digest.bytes().all(|b| b.is_ascii_hexdigit())
                )
            }
        }
        for id in [
            "",
            "direct",
            "../codex",
            "cmd.exe",
            "codex --exec",
            "qwen&echo",
            "D:/tools",
        ] {
            assert!(recipe(id).is_err());
        }
    }
    #[test]
    fn rejects_traversal_and_unexpected_locations() {
        let root = Path::new("here");
        for path in ["../x", "x/../../file", "/file", "C:/bin", "a:stream"] {
            assert!(safe_child(root, Path::new(path)).is_err())
        }
        assert_eq!(
            safe_child(root, Path::new("x/y")).unwrap(),
            root.join("x/y")
        );
    }
    #[test]
    fn guards_existing_installs_and_cancellation() {
        let tmp = tempfile::tempdir().unwrap();
        let spec = recipe("codex").unwrap();
        let lease = Job::start("codex".into(), None).unwrap();
        assert!(Job::start("dsh".into(), None).is_err());
        let existing = tmp.path().join("codex");
        fs::write(&existing, "preserve").unwrap();
        assert!(lease
            .0
            .install_into(tmp.path(), &spec)
            .unwrap_err()
            .contains("未覆盖"));
        assert_eq!(fs::read_to_string(&existing).unwrap(), "preserve");
        cancel_agent_install("dsh".into()).unwrap();
        lease.0.check().unwrap();
        cancel_agent_install("codex".into()).unwrap();
        assert!(lease.0.check().is_err());
        drop(lease);
        assert!(Job::start("dsh".into(), None).is_ok());
    }

    /// Explicit opt-in integration test. Never probes or modifies the real
    /// runtime tree, even if the same agent is currently being used.
    #[test]
    #[ignore = "requires Windows, network access and third-party installations"]
    fn live_install_in_temporary_directory() {
        let engines = std::env::var("AGENTSCHAT_INSTALL_TEST").expect("comma separated client ids");
        let rt = tokio::runtime::Runtime::new().unwrap();
        let _entered = rt.enter();
        let temp = tempfile::Builder::new()
            .prefix("ac-test-")
            .tempdir()
            .unwrap();
        let home = temp.path().join("profile");
        fs::create_dir(&home).unwrap();
        let mut failed = Vec::new();
        for engine in engines.split(',') {
            let spec = recipe(engine).unwrap();
            let job = Job {
                engine: engine.into(),
                stop: AtomicBool::new(false),
                progress: None,
            };
            let result = job.install_into(temp.path(), &spec).and_then(|_| {
                let p = discovery::managed_program(engine, &temp.path().join(engine), temp.path())
                    .ok_or(VERIFY_ERROR)?;
                let mut cmd = p.command(&home);
                process::isolated(&mut cmd, &home)?;
                job.run(cmd.arg("--version"), &home, 60, "移动后无法运行。")
            });
            eprintln!("LIVE {engine} {result:?}");
            if result.is_err() {
                failed.push(engine)
            }
        }
        assert!(failed.is_empty(), "{failed:?}");
    }
}
