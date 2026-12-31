//! Treat every model path as untrusted. Snapshot authorized files at approval,
//! edit an overlay, and compare the complete read set again before applying it.
use super::{external, types::*};
use serde::Serialize;
use sha2::{Digest, Sha256};
mod protected;
pub use protected::ReadRequest;
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
const MAX_FILE: usize = 512 * 1024;
const MAX_CHANGE: usize = 6 * 1024 * 1024;
const MAX_ITEMS: usize = 10000;

pub fn contains(base: &str, other: &str) -> bool {
    other == base
        || other
            .strip_prefix(base)
            .is_some_and(|tail| tail.starts_with('/'))
}
fn forbidden(part: &str, external: bool) -> bool {
    let name = part.to_lowercase();
    let first = name.split('.').next().unwrap_or("").trim_end();
    name.is_empty()
        || (name.starts_with('.') && !(external && matches!(name.as_str(),
            ".gitignore" | ".gitattributes" | ".github" | ".editorconfig" | ".scratch"
            | ".prettierignore" | ".prettierrc" | ".eslintrc" | ".vscode")))
        || name.ends_with([' ', '.'])
        || name.contains([':', '*', '?', '"', '<', '>', '|', '~'])
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        || matches!(
            first,
            "nul" | "aux" | "prn" | "con" | "conin$" | "conout$" | "clock$"
        )
        || ((first.starts_with("com") || first.starts_with("lpt"))
            && first[3..].chars().count() == 1
            && first[3..].chars().all(|c| c.is_numeric()))
        || (!external && matches!(
            name.as_str(),
            "node_modules"
                | "target"
                | "dist"
                | "vendor"
                | "bin"
                | "obj"
                | "build"
                | "out"
                | "release"
                | "coverage"
                | "__pycache__"
                | "venv"
        ))
        || matches!(
            name.as_str(),
            "secrets"
                | "credentials"
                | "ssh"
                | "appdata"
                | "ntuser.dat"
                | "desktop.ini"
                | "autorun.inf"
                | "id_rsa"
                | "id_ed25519"
                | "id_dsa"
                | "id_ecdsa"
                | "auth.json"
                | "cookies.json"
                | "credentials.json"
                | "tokens.json"
                | "token.json"
                | "web.config"
                | "thumbs.db"
        )
        || [
            "credentials.",
            "client_secret",
            "secrets.",
            "service-account",
            "serviceaccount.",
            "private-key",
            "private_key",
            "passwords.",
            "kubeconfig",
        ]
        .iter()
        .any(|p| name.starts_with(p))
        || (!external && name.rsplit('.').next() == Some("log"))
        || matches!(
            name.rsplit('.').next(),
            Some(
                "env"
                    | "pem"
                    | "key"
                    | "p12"
                    | "pfx"
                    | "jks"
                    | "keystore"
                    | "kdbx"
                    | "sqlite"
                    | "db"
                    | "sqlite3"
                    | "dll"
                    | "exe"
                    | "msi"
                    | "com"
                    | "scr"
                    | "sys"
                    | "lnk"
                    | "url"
                    | "reg"
                    | "vbs"
                    | "hta"
                    | "jar"
                    | "zip"
                    | "gz"
                    | "7z"
                    | "rar"
                    | "bin"
                    | "pdf"
                    | "docx"
                    | "xlsx"
                    | "psd"
                    | "ico"
                    | "png"
                    | "webp"
                    | "jpg"
                    | "jpeg"
                    | "bmp"
                    | "woff"
                    | "woff2"
                    | "mp4"
                    | "mp3"
                    | "wav"
                    | "gif"
            )
        )
}
pub fn relative(raw: &str) -> Res<String> {
    checked_name(raw, false)
}
// Project discovery intentionally skips dependency and generated folders.
// A local file outside the project may live there, e.g. a referenced build log.
pub(super) fn checked_name(raw: &str, external: bool) -> Res<String> {
    let path = raw.replace('\\', "/");
    if path.len() > 460 || path.split('/').count() > 30 || path.split('/').any(|p| forbidden(p, external)) {
        return Err(format!("路径受保护或不合法 · {}", clip(raw, 120)));
    }
    Ok(path)
}
pub fn access(rules: &[Rule], file: &str) -> Access {
    let path = file.to_lowercase();
    rules
        .iter()
        .filter(|rule| contains(&rule.path.to_lowercase(), &path))
        .map(|rule| rule.access)
        .min()
        .unwrap_or(Access::Full)
}
fn linked(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.file_type().is_symlink()
    }
}
fn hardlink(f: &File) -> Res<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) } == 0 {
            return Err("无法确认文件身份".into());
        }
        Ok(info.nNumberOfLinks != 1)
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(f.metadata().map_err(|_| "无法读取文件属性")?.nlink() != 1)
    }
}
fn chain(path: &Path) -> Res<()> {
    for part in path.ancestors() {
        match fs::symlink_metadata(part) {
            Ok(m) if linked(&m) => return Err("项目路径不允许链接、联接或重解析点".into()),
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err("无法检查路径，请检查目录权限".into())
            }
            _ => (),
        }
    }
    Ok(())
}
pub fn root(path: &str) -> Res<PathBuf> {
    checked_directory(path, false)
}
// A specific file can sit directly under a drive or the user's home.
// This never turns the drive or home into a project or a scan root.
pub(super) fn checked_directory(path: &str, parent_only: bool) -> Res<PathBuf> {
    let p = Path::new(path);
    if !p.is_absolute()
        || path.starts_with('\\')
        || path.starts_with("//")
        || path
            .split(['\\', '/'])
            .any(|part| matches!(part, "." | ".."))
    {
        return Err("请选择本机项目的绝对路径".into());
    }
    chain(p)?;
    let real = fs::canonicalize(p).map_err(|_| "项目路径不存在或不可读")?;
    if !real.is_dir()
        || !parent_only && (real.parent().is_none()
        || dirs::home_dir()
            .and_then(|h| fs::canonicalize(h).ok())
            .as_ref()
            == Some(&real))
    {
        return Err("请选择具体的项目文件夹，不能使用磁盘根目录或用户主目录".into());
    }
    #[cfg(windows)]
    {
        if !real.to_string_lossy().starts_with(r"\\?\")
            || real.to_string_lossy().starts_with(r"\\?\UNC\")
        {
            return Err("仅支持本地磁盘项目".into());
        }
        for var in ["WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"] {
            if let Some(v) = std::env::var_os(var).and_then(|p| fs::canonicalize(p).ok()) {
                if real
                    .to_string_lossy()
                    .to_lowercase()
                    .starts_with(&v.to_string_lossy().to_lowercase())
                {
                    return Err("请选择系统目录外的项目文件夹".into());
                }
            }
        }
        for comp in real.components().filter_map(|c| {
            if let std::path::Component::Normal(s) = c {
                Some(s.to_string_lossy().to_lowercase())
            } else {
                None
            }
        }) {
            if matches!(
                comp.as_str(),
                ".ssh"
                    | ".git"
                    | ".gnupg"
                    | ".aws"
                    | ".azure"
                    | ".kube"
                    | ".codex"
                    | "startup"
                    | "credentials"
                    | "secrets"
            ) {
                return Err("此目录不能作为项目使用".into());
            }
        }
    }
    Ok(real)
}
pub fn display_root(p: &Path) -> String {
    p.to_string_lossy().trim_start_matches(r"\\?\").to_owned()
}

// The OS releases these locks if the process crashes. Shared locks on parents
// permit siblings, and block accidental use of an enclosing or nested project.
pub fn lock_root(p: &Path) -> Res<Vec<File>> {
    let base = std::env::temp_dir().join("AgentsChat-project-locks");
    fs::create_dir_all(&base).map_err(|_| "无法准备项目锁")?;
    let mut locks = vec![];
    for (i, dir) in p.ancestors().enumerate() {
        let key = Sha256::digest(dir.to_string_lossy().to_lowercase().as_bytes());
        let f = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(base.join(format!("{key:x}.lock")))
            .map_err(|_| "项目锁打开失败")?;
        let locked = if i == 0 {
            f.try_lock()
        } else {
            f.try_lock_shared()
        };
        locked.map_err(|_| "项目或它的父子目录已有任务。请先验收或取消该任务。")?;
        locks.push(f);
    }
    Ok(locks)
}
// In a TypeScript regex scanner "token" can be a match object, not a
// credential. Match only a complete declaration or iteration expression.
// Quotes, literals, comments and any other statements still go through the
// ordinary checks. In particular never unmask a file to make a test pass.
fn regex_match_variable(line: &str) -> bool {
    static STATEMENT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"^(?:let\s+token\s*:\s*RegExp(?:Exec|Match)Array(?:\s*\|\s*null)?\s*;?",
            r"|while\s*\(\s*\(\s*token\s*=\s*[A-Za-z_$][\w$]*\.exec\s*\(",
            r"\s*[A-Za-z_$][\w$]*\s*\)\s*\)\s*\)\s*\{)$"
        )).expect("regex scanner syntax")
    });
    STATEMENT.is_match(line.trim())
}

// The optional byte position marks the start of a credential-like value.
// Binary files and private key blocks cannot be handled a line at a time.
fn finding(s: &str) -> Option<(&'static str, Option<usize>)> {
    if s.contains('\0') {
        return Some(("检测到空字节，可能是二进制内容或非 UTF-8 编码", None));
    }
    let low = s.to_lowercase();
    if low.contains("-----begin ") && low.contains("private key-----") {
        return Some(("检测到私钥标记", None));
    }
    let mut hit = None;
    for p in [
        "sk-",
        "github_pat_",
        "ghp_",
        "gho_",
        "akia",
        "xoxb-",
        "bearer ",
    ] {
        for (start, prefix) in low.match_indices(p) {
            // An ordinary identifier like task-runner-... isn't a token.
            if low[..start].ends_with(|ch: char| ch.is_ascii_alphanumeric()) {
                continue;
            }
            let v = &low[start + prefix.len()..];
            if v.chars()
                .take_while(|c| c.is_ascii_alphanumeric() || "-._".contains(*c))
                .take(18)
                .count()
                == 18
            {
                hit = Some(hit.map_or(start, |i: usize| i.min(start)));
                break;
            }
        }
    }
    // These are fixed labels. Do not copy arbitrary keys or values into errors.
    let mut label = "检测到疑似密钥或访问令牌";
    for (key, reason) in [
        ("api_key", "api_key 字段疑似包含密钥"),
        ("api-key", "api-key 字段疑似包含密钥"),
        ("apikey", "apikey 字段疑似包含密钥"),
        ("password", "password 字段疑似包含密码"),
        ("private_key", "private_key 字段疑似包含私钥"),
        ("access_token", "access_token 字段疑似包含令牌"),
        ("secret_key", "secret_key 字段疑似包含密钥"),
        ("client_secret", "client_secret 字段疑似包含凭据"),
        ("token", "token 字段疑似包含令牌"),
    ] {
        for (start, key) in low.match_indices(key) {
            let v = &low[start + key.len()..];
            let trim = [' ', '\t', '\'', '"'];
            let v = v.trim_start_matches(trim);
            if !v.starts_with([':', '=']) {
                continue;
            }
            if key == "token" && regex_match_variable(s) {
                continue;
            }
            let v = v[1..].trim_start_matches(trim);
            if !["process.env", "std::env", "self."]
                .iter()
                .any(|prefix| v.starts_with(prefix))
                && v.chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || "-._+/=".contains(*c))
                    .take(12)
                    .count()
                    == 12
            {
                let pos = low.len() - v.len();
                if hit.is_none_or(|earlier| pos < earlier) {
                    label = reason;
                    hit = Some(pos);
                }
                break;
            }
        }
    }
    // Non-ASCII case conversion can change byte offsets. In that case
    // protect the entire line instead of slicing at an uncertain position.
    hit.map(|pos| {
        let exact = s.is_ascii()
            || (s.is_char_boundary(pos) && s[..pos].to_lowercase() == low[..pos]);
        (label, Some(if exact { pos } else { 0 }))
    })
}
fn first_blocked_line(body: &str) -> Option<(usize, &'static str)> {
    body.lines()
        .enumerate()
        .find_map(|(i, s)| finding(s).map(|(reason, _)| (i + 1, reason)))
}
pub fn sensitive(body: &str) -> bool {
    first_blocked_line(body).is_some()
}
pub fn redact(s: &str, limit: usize) -> String {
    let mut out = String::new();
    for line in s.lines() {
        if out.len() > limit * 4 {
            break;
        }
        if sensitive(line) {
            out.push_str("[已隐藏可能的凭据]")
        } else {
            out.push_str(line)
        }
        out.push('\n')
    }
    clip(out.trim(), limit)
}

/// Redact credential-like lines while preserving every other character.
/// Callers that need a bounded value must check the size before using this
/// helper. Unlike `redact`, this function never appends an ellipsis or drops
/// the tail of an Agent message.
pub fn redact_full(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for segment in s.split_inclusive('\n') {
        let line = segment.trim_end_matches(&['\r', '\n'][..]);
        if sensitive(line) {
            out.push_str("[已隐藏可能的凭据]");
            if segment.ends_with('\n') {
                out.push('\n');
            }
        } else {
            out.push_str(segment);
        }
    }
    out
}

#[derive(Default)]
pub struct Index {
    pub files: BTreeMap<String, String>,
    pub limited: bool,
}
pub fn scan(root: &Path, rules: &[Rule]) -> Res<Index> {
    scan_files(root, rules, false)
}
pub(super) fn scan_files(root: &Path, rules: &[Rule], external: bool) -> Res<Index> {
    let mut index = Index::default();
    let mut stack = vec![(root.to_owned(), String::new())];
    let mut seen = 0;
    while let Some((dir, prefix)) = stack.pop() {
        if seen >= MAX_ITEMS * 4 || index.files.len() >= MAX_ITEMS {
            index.limited = true;
            break;
        }
        chain(&dir)?;
        let ls = match fs::read_dir(&dir) {
            Ok(ls) => ls,
            Err(_) if dir != root => continue,
            Err(_) => return Err("无法读取项目目录".into()),
        };
        for item in ls.flatten() {
            seen += 1;
            if seen >= MAX_ITEMS * 4 || index.files.len() >= MAX_ITEMS {
                index.limited = true;
                break;
            }
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let Ok(path) = checked_name(&format!("{prefix}{name}"), external) else {
                continue;
            };
            if access(rules, &path) == Access::Deny || sensitive(&name) {
                continue;
            }
            let Ok(m) = fs::symlink_metadata(item.path()) else {
                continue;
            };
            if linked(&m) {
                continue;
            }
            if m.is_dir() {
                stack.push((item.path(), format!("{path}/")))
            } else if m.is_file()
                && m.len() <= MAX_FILE as u64
                && !path.to_lowercase().ends_with(".pptx")
            {
                index.files.insert(path.to_lowercase(), path);
            }
        }
    }
    Ok(index)
}
impl Index {
    pub fn shortlist(&self, goal: &str) -> String {
        let goal = goal.to_lowercase();
        let mut paths = self.files.values().collect::<Vec<_>>();
        paths.sort_by_cached_key(|p| {
            let lower = p.to_lowercase();
            let name = lower.rsplit('/').next().unwrap_or("");
            let score = if goal.contains(name) || goal.contains(&lower) {
                0
            } else if matches!(
                name,
                "package.json"
                    | "readme.md"
                    | "cargo.toml"
                    | "makefile"
                    | "index.html"
                    | "requirements.txt"
                    | "pyproject.toml"
                    | "agents.md"
                    | "main.rs"
                    | "main.tsx"
                    | "main.py"
                    | "index.ts"
            ) {
                1
            } else if lower.starts_with("src/") || lower.starts_with("tests/") {
                2
            } else {
                3
            };
            (score, p.len())
        });
        let mut out = String::new();
        for p in paths.into_iter().take(320) {
            if out.len() + p.len() > 7700 {
                break;
            }
            out.push_str(p);
            out.push('\n')
        }
        out
    }
}
pub fn check_path(root: &Path, rel: &str) -> Res<PathBuf> {
    checked_file(root, rel, false)
}
pub(super) fn checked_file(root: &Path, rel: &str, external: bool) -> Res<PathBuf> {
    let joined = root.join(checked_name(rel, external)?);
    chain(&joined)?;
    // Canonicalize existing ancestors too. This rejects short-name aliases,
    // a file as a parent, and paths that resolve outside this project.
    for a in joined.ancestors() {
        if a == root {
            break;
        }
        match fs::symlink_metadata(a) {
            Ok(m) => {
                if (a != joined && !m.is_dir()) || (a == joined && !m.is_file()) {
                    return Err(format!("文件与目录冲突 · {rel}"));
                }
                let real = fs::canonicalize(a).map_err(|_| format!("路径无法访问 · {rel}"))?;
                if real.to_string_lossy().to_lowercase() != a.to_string_lossy().to_lowercase() {
                    return Err(format!("检测到路径别名 · {rel}"));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(format!("路径不可读 · {rel}")),
        }
    }
    Ok(joined)
}
pub(crate) fn original(root: &Path, rel: &str) -> Result<Option<Vec<u8>>, ActionError> {
    read_original(check_path(root, rel)?, rel)
}
pub(super) fn read_original(path: PathBuf, rel: &str) -> Result<Option<Vec<u8>>, ActionError> {
    let Some(bytes) = read_source(path, rel)? else { return Ok(None) };
    if let Some((line, reason)) = first_blocked_line(std::str::from_utf8(&bytes).unwrap()) {
        return Err(ActionError::Blocked { path: rel.to_owned(), line, reason });
    }
    Ok(Some(bytes))
}
// Unfiltered text stays inside this module. Unplanned reads, entry discovery
// and unrelated files in a test copy must still use the strict reader above.
fn read_source(path: PathBuf, rel: &str) -> Result<Option<Vec<u8>>, ActionError> {
    let f = match File::open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(format!("无法读取 · {rel}").into()),
    };
    if hardlink(&f)? {
        return Err(format!("跳过硬链接 · {rel}").into());
    }
    if rel.to_lowercase().ends_with(".pptx") {
        return Err("对于现有 PPT 请指定新的输出文件名".into());
    }
    let mut bytes = Vec::new();
    f.take((MAX_FILE + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "读取失败")?;
    if bytes.len() > MAX_FILE {
        return Err(format!("单文件超过 512 KiB · {rel}").into());
    }
    let blocked = |line, reason| ActionError::Blocked {
        path: rel.to_owned(),
        line,
        reason,
    };
    std::str::from_utf8(&bytes).map_err(|e| {
        let line = 1 + bytes[..e.valid_up_to()]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        blocked(line, "无法按 UTF-8 读取，可能是其他编码或二进制文件")
    })?;
    Ok(Some(bytes))
}
#[derive(Clone)]
pub struct Artifact {
    pub path: String,
    pub bytes: Vec<u8>,
    pub description: Option<String>,
    pub author: usize,
}
impl Artifact {
    pub fn text(&self) -> &str {
        self.description
            .as_deref()
            .unwrap_or_else(|| std::str::from_utf8(&self.bytes).unwrap_or(""))
    }
}
pub struct Workspace {
    pub(super) entry: super::entry::Graph,
    pub root: PathBuf,
    pub index: Index,
    pub(super) external_locks: Vec<File>,
    pub(super) approved_commands: super::local_command::Approved,
    pub base: HashMap<String, Option<Vec<u8>>>,
    protected: HashMap<String, protected::ProtectedFile>,
    read_nonce: uuid::Uuid,
    pub changes: BTreeMap<String, Artifact>,
    pub(super) slices: HashMap<String, super::editing::Progress>,
    pub(super) before_repair: Option<super::settlement::Candidate>,
    /// Files materialized for the optional local preview. The original bytes
    /// stay in memory until the run is accepted or rolled back.
    pub preview_backup: BTreeMap<String, Option<Vec<u8>>>,
}
#[derive(Clone, Debug, Serialize)]
pub struct Diff {
    pub path: String,
    pub before: String,
    pub after: String,
    pub binary: bool,
    /// The kind is derived from the frozen baseline and candidate overlay.
    /// Deletions are not part of the current write protocol, so this remains
    /// `add` or `modify` until a deletion artifact is explicitly authorized.
    pub nature: &'static str,
}
impl Workspace {
    pub fn new(root: PathBuf, index: Index) -> Self {
        Self {
            entry: Default::default(),
            root,
            index,
            external_locks: Vec::new(),
            approved_commands: Default::default(),
            base: Default::default(),
            protected: Default::default(),
            read_nonce: uuid::Uuid::new_v4(),
            changes: Default::default(),
            slices: Default::default(),
            before_repair: None,
            preview_backup: Default::default(),
        }
    }
    fn file(&self, path: &str) -> Res<PathBuf> {
        if !external::absolute(path) {
            return check_path(&self.root, path);
        }
        if !self.base.contains_key(path) || self.external_locks.is_empty() {
            return Err("外部文件未获本轮授权".into());
        }
        external::file(&self.root, path)
    }
    pub(super) fn clear_base(&mut self) {
        self.before_repair = None;
        self.base.clear();
        self.protected.clear();
    }
    pub(super) fn forget_protected(&mut self) {
        self.protected.clear();
    }
    // Keep hidden-only edits visible to host-side evidence without sending
    // the original or its standalone digest to the renderer or the worker.
    pub(super) fn bind_protected_input(&self, path: &str, manifest: &mut super::evidence::Manifest) {
        if let Some(file) = self.protected.get(path) {
            manifest.part("protected-origin/1");
            manifest.part(&file.fingerprint);
        }
    }
    pub(super) fn masked(&self, path: &str) -> bool {
        self.protected.contains_key(path)
    }
    pub(super) fn may_read(&self, spec: &Spec, t: &Task, path: &str) -> bool {
        self.protected.get(path).is_none_or(|file| {
            file.allows(t) || spec.permitted(t).is_ok_and(|cap| {
                cap.min(access(&spec.rules, path)) == Access::Full
            })
        })
    }
    fn disk_bytes<'a>(&self, path: &str, bytes: &'a [u8]) -> Res<std::borrow::Cow<'a, [u8]>> {
        match self.protected.get(path) {
            None => Ok(bytes.into()),
            Some(file) => Ok(file.restore(path, bytes)?.into()),
        }
    }
    // Compare the real bytes, including hidden fields, without returning them
    // to the scheduler. An external edit of just a credential is a conflict.
    fn current(&self, path: &str) -> Result<Option<Vec<u8>>, ActionError> {
        let file = self.file(path)?;
        if self.masked(path) {
            read_source(file, path)
        } else if self.preview_backup.contains_key(path) {
            fs::read(file).map(Some).map_err(|_| format!("预览文件无法读取 · {path}").into())
        } else {
            read_original(file, path)
        }
    }
    fn matches_base(&self, path: &str, current: Option<&[u8]>) -> bool {
        if let Some(file) = self.protected.get(path) {
            return current.is_some_and(|bytes| file.unchanged(bytes));
        }
        match self.base.get(path).and_then(Option::as_deref) {
            None => current.is_none(),
            Some(old) => Some(old) == current,
        }
    }
    fn matches_candidate(&self, path: &str, current: Option<&[u8]>) -> bool {
        self.changes.get(path).is_some_and(|a| {
            self.disk_bytes(path, &a.bytes).is_ok_and(|b| Some(b.as_ref()) == current)
        })
    }
    pub(super) fn original_unchanged(&self, path: &str) -> Res<bool> {
        let bytes = self.current(path).map_err(ActionError::into_message)?;
        Ok(self.matches_base(path, bytes.as_deref()))
    }
    /// Check the entire working set before withdrawing any files. A retry of
    /// an inspection can leave the approved on-disk preview and backup intact.
    pub(super) fn check_resume(&self) -> Res<()> {
        for path in self.base.keys() {
            if self.preview_backup.contains_key(path) {
                let bytes = self.current(path).map_err(ActionError::into_message)?;
                if !self.matches_candidate(path, bytes.as_deref()) {
                    return Err(format!("预览文件已被外部修改，保留磁盘现状 · {path}"));
                }
            } else if !self.original_unchanged(path)? {
                return Err(format!("基线已变化，请核对并重新规划 · {path}"));
            }
        }
        Ok(())
    }
    #[cfg(test)]
    pub fn freeze(&mut self, tasks: &[Task]) -> Result<(), ActionError> {
        self.freeze_inner(None, tasks, 0, &[])
    }
    pub(super) fn freeze_approved(
        &mut self, spec: &Spec, tasks: &[Task], version: u32, grants: &[String],
    ) -> Result<(), ActionError> {
        self.freeze_inner(Some(spec), tasks, version, grants)
    }
    fn freeze_inner(
        &mut self, spec: Option<&Spec>, tasks: &[Task], version: u32, grants: &[String],
    ) -> Result<(), ActionError> {
        self.external_locks.clear();
        self.approved_commands.clear();
        let mut locks = Vec::new();
        let mut base = HashMap::new();
        let mut protected = HashMap::new();
        let mut files = Vec::new();
        let approval = spec.map(|spec| protected::Approval { spec, version, grants, nonce: &self.read_nonce });
        let mut size = 0;
        for task in tasks.iter().filter(|t| t.enabled) {
            if external::requested(task) && !spec.is_some_and(|s| s.permitted(task) == Ok(Access::Full)) {
                return Err("外部文件及命令需要完全权限".into());
            }
            for path in task.reads.iter().chain(&task.writes) {
                if base.contains_key(path) {
                    continue;
                }
                let outside = external::absolute(path);
                let file = if outside {
                    let file = external::file(&self.root, path)?;
                    locks.extend(lock_root(&file)?);
                    file
                } else {
                    check_path(&self.root, path)?
                };
                let src = if let Some(approval) = &approval {
                    match protected::read(file, path, &mut size) {
                        Ok((bytes, Some(mut masked))) => {
                            files.extend(approval.request(tasks, path, masked.line, masked.reason, Some(&mut masked))?);
                            protected.insert(path.clone(), masked);
                            bytes
                        }
                        Ok((bytes, None)) => bytes,
                        Err(ActionError::Blocked { line, reason, .. }) => {
                            files.extend(approval.request(tasks, path, line, reason, None)?);
                            // Deduplicate this path. No partial snapshot is installed.
                            base.insert(path.clone(), None);
                            continue;
                        }
                        Err(error) => return Err(error),
                    }
                } else {
                    let bytes = read_original(file, path)?;
                    size += bytes.as_ref().map_or(0, Vec::len);
                    bytes
                };
                if !outside && src.is_some() != self.index.files.contains_key(&path.to_lowercase()) {
                    return Err(format!("目录已变化或文件不在允许范围，请重新规划 · {path}").into());
                }
                if size > 16 * 1024 * 1024 {
                    return Err("本轮读取范围过大，请拆分为更小的任务".into());
                }
                base.insert(path.clone(), src);
            }
        }
        if files.iter().any(|file| file.pending(grants)) {
            return Err(ActionError::FileAccess { files });
        }
        self.base = base;
        self.protected = protected;
        self.slices.clear();
        self.external_locks = locks;
        Ok(())
    }
    /// Check the explicit read/write set without exposing file contents. The
    /// result is persisted in the public View so the user can distinguish a
    /// verified prerequisite from a missing or indeterminate one. When a
    /// candidate is already materialized, the candidate itself is the expected
    /// current value and is accepted only if it has not been edited outside
    /// AgentsChat.
    pub fn preflight(&self, tasks: &[Task]) -> Vec<PreconditionEvidence> {
        self.preflight_stage(tasks, None, None)
    }
    /// Check only the stage being dispatched. A missing read may be approved
    /// before execution when an earlier enabled task explicitly declares that
    /// path in `writes`. During execution the producer must be done and its
    /// complete overlay artifact must exist. No path is fabricated here.
    pub fn preflight_stage(
        &self,
        tasks: &[Task],
        stage: Option<usize>,
        states: Option<&[String]>,
    ) -> Vec<PreconditionEvidence> {
        let checked = now();
        let mut seen = std::collections::HashSet::new();
        let mut result = Vec::new();
        for (index, task) in tasks.iter().enumerate() {
            if !task.enabled {
                continue;
            }
            if stage.is_some_and(|value| task.stage != value) {
                continue;
            }
            for (operation, paths) in [("读取", &task.reads), ("写入", &task.writes)] {
                for path in paths {
                    let key = (index + 1, operation, path.to_lowercase());
                    if !seen.insert(key) {
                        continue;
                    }
                    let (status, evidence) = match self.current(path) {
                        Err(error) => ("unknown", error.into_message()),
                        Ok(current) => {
                            let expected = self.base.get(path);
                            let baseline_matches = self.matches_base(path, current.as_deref());
                            if self.preview_backup.contains_key(path) {
                                if self.matches_candidate(path, current.as_deref()) {
                                    ("passed", "候选文件仍与本地预览一致".to_owned())
                                } else {
                                    ("failed", "已写入的候选发生外部修改，已停止操作".to_owned())
                                }
                            } else if !baseline_matches && expected.is_some_and(Option::is_some) {
                                ("failed", "文件在核对后发生外部修改，已阻止覆盖".to_owned())
                            } else if !baseline_matches && expected.is_some() {
                                ("failed", "目标在核对后出现，已阻止覆盖".to_owned())
                            } else if operation == "读取" && current.is_none() {
                                let producer = tasks[..index].iter().enumerate().rev().find(|(_, prior)| {
                                    prior.enabled && prior.writes.iter().any(|declared| {
                                        declared.eq_ignore_ascii_case(path)
                                    })
                                });
                                match producer {
                                    None => ("failed", "目标文件不存在，且没有成功上游声明该产物，无法读取".to_owned()),
                                    Some((producer_index, _)) => {
                                        let state = states
                                            .and_then(|items| items.get(producer_index))
                                            .map(String::as_str);
                                        if state.is_none() {
                                            ("candidate", "等待已声明的上游任务成功生成候选文件".to_owned())
                                        } else if state == Some("done") && self.changes.contains_key(path) {
                                            ("passed", "上游已成功交付候选文件，读取使用本地完整内容".to_owned())
                                        } else if state == Some("done") {
                                            ("failed", "上游已标记完成，但候选文件未实际生成".to_owned())
                                        } else {
                                            ("blocked", "上游任务未成功完成，不能读取未生成的候选文件".to_owned())
                                        }
                                    }
                                }
                            } else if operation == "写入" && current.is_none() {
                                ("passed", "目标不存在，将按新文件创建并避免覆盖".to_owned())
                            } else if operation == "写入" {
                                ("passed", "目标存在，已记录基线，应用时会再次核对".to_owned())
                            } else {
                                ("passed", "目标存在，读取基线已核对".to_owned())
                            }
                        }
                    };
                    result.push(PreconditionEvidence {
                        task: index + 1,
                        path: path.clone(),
                        operation: operation.to_owned(),
                        status: status.to_owned(),
                        evidence,
                        checked,
                    });
                }
            }
        }
        result
    }
    pub fn text(&self, path: &str) -> Option<&str> {
        self.changes.get(path).map(Artifact::text).or_else(|| {
            self.base
                .get(path)?
                .as_deref()
                .and_then(|b| std::str::from_utf8(b).ok())
        })
    }
    pub fn diff(&self, path: &str) -> Res<Diff> {
        let (changes, path) = match path.strip_prefix(":before-repair:") {
            Some(name) => (&self.before_repair.as_ref().ok_or("返工前的快照已释放")?.changes, name),
            None => (&self.changes, path),
        };
        let a = changes.get(path).ok_or_else(|| {
            if self.changes.is_empty() {
                // A completed run may have been restored in a new process, or
                // a failed/cancelled run may have released its overlay. Never
                // read the current file here to reconstruct a historical diff.
                "该轮没有可用的前后快照，无法从当前磁盘重建差异".to_owned()
            } else {
                format!("文件不在该轮的差异快照中 · {path}")
            }
        })?;
        let before = self.base.get(path).cloned().flatten();
        Ok(Diff {
            path: path.into(),
            before: before
                .as_ref()
                .map(|b| String::from_utf8_lossy(b).to_string())
                .unwrap_or_default(),
            after: a.text().into(),
            binary: a.description.is_some(),
            nature: if before.is_none() { "add" } else { "modify" },
        })
    }
    pub fn list(&self) -> Vec<Change> {
        self.changes
            .values()
            .map(|a| Change {
                path: a.path.clone(),
                nature: if self.base[&a.path].is_none() {
                    "add"
                } else {
                    "modify"
                },
                bytes: a.bytes.len(),
                author: a.author,
                binary: a.description.is_some(),
            })
            .collect()
    }
    // A previous worker may have finished this exact slice before takeover.
    // Both principals must have write permission. Never reattribute the change.
    fn author_ok(&self, spec: &Spec, t: &Task, a: &Artifact) -> bool {
        t.model == a.author
            || (self.slices.get(&t.task_id).is_some_and(|p| p.owns(a))
                && spec
                    .permitted(&Task {
                        model: a.author,
                        ..t.clone()
                    })
                    .is_ok_and(|level| {
                        level >= Access::Write
                            && (!external::absolute(&a.path) || level == Access::Full)
                    }))
    }
    pub fn stage(&mut self, spec: &Spec, t: &Task, items: Vec<Artifact>) -> Res<()> {
        let cap = spec.permitted(t)?;
        let mut size = 0;
        let mut seen = std::collections::HashSet::new();
        for a in &items {
            if cap.min(access(&spec.rules, &a.path)) < Access::Write
                || (external::absolute(&a.path) && cap != Access::Full)
                || !t.writes.contains(&a.path)
                || !self.base.contains_key(&a.path)
                || !self.may_read(spec, t, &a.path)
                || !seen.insert(&a.path)
                || !self.author_ok(spec,t,a)
                || !matches!(spec.stage(t.stage)?.kind, Kind::Build | Kind::Slides)
            {
                return Err(format!("未授权写入 · {}", a.path));
            }
            if a.bytes.is_empty() || a.bytes.len() > MAX_FILE || sensitive(a.text()) {
                return Err(format!("内容为空、过大或疑似含有凭据 · {}", a.path));
            }
            if self.protected.iter().any(|(path, file)| path != &a.path && file.contains_marker(a.text())) {
                return Err(format!("请勿把其他文件的脱敏标记复制到此文件 · {}", a.path));
            }
        }
        // Enforce the change budget on the visible and restored forms, even
        // when a long credential has been replaced by a short placeholder.
        let kept = self.changes.values().filter(|a| !seen.contains(&a.path));
        for a in items.iter().chain(kept) {
            size += a.bytes.len().max(self.disk_bytes(&a.path, &a.bytes)?.len());
        }
        if size > MAX_CHANGE {
            return Err("本轮改动超出 6 MiB，请拆分任务".into());
        }
        for a in items {
            if self.base[&a.path].as_ref() == Some(&a.bytes) {
                self.changes.remove(&a.path);
            } else {
                self.changes.insert(a.path.clone(), a);
            }
        }
        Ok(())
    }

    fn unchanged(&self, rel: &str) -> Res<()> {
        if !self.original_unchanged(rel)? {
            return Err(format!(
                "文件已有外部改动，已阻止覆盖。请保留新内容并重新规划 · {rel}"
            ));
        }
        Ok(())
    }
    pub fn apply(&self, spec: &Spec, tasks: &[Task]) -> Res<()> {
        if root(&spec.root)? != self.root {
            return Err("项目位置已改变，请重新选择。".into());
        }
        for p in self.base.keys() {
            if !self.preview_backup.contains_key(p) {
                self.unchanged(p)?;
            }
        }
        let mut prepared = Vec::new();
        for (name, a) in &self.changes {
            if !tasks.iter().any(|t| {
                t.enabled && self.author_ok(spec,t,a)
                    && t.writes.contains(name)
                    && spec
                        .permitted(t)
                        .is_ok_and(|p| p.min(access(&spec.rules, name)) >= Access::Write
                            && (!external::absolute(name) || p == Access::Full))
            }) {
                return Err(format!("授权已失效 · {name}"));
            }
            // Check previews together below, without preparing a second copy.
            if self.preview_backup.contains_key(name) {
                continue;
            }
            let path = self.file(name)?;
            let parent = path.parent().ok_or("目录不存在")?;
            fs::create_dir_all(parent).map_err(|_| format!("无法创建父目录 · {name}"))?;
            self.file(name)?;
            let mut temp = tempfile::NamedTempFile::new_in(parent)
                .map_err(|_| format!("目录不可写 · {name}"))?;
            temp.write_all(&self.disk_bytes(name, &a.bytes)?)
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|_| format!("无法暂存文件 · {name}"))?;
            if let Ok(meta) = fs::metadata(&path) {
                if meta.permissions().readonly() {
                    return Err(format!("磁盘文件为只读 · {name}"));
                }
                temp.as_file()
                    .set_permissions(meta.permissions())
                    .map_err(|_| "无法保留文件属性")?;
            }
            prepared.push((name, path, temp))
        }
        for name in self.preview_backup.keys() {
            let current = fs::read(self.file(name)?).ok();
            if !self.matches_candidate(name, current.as_deref()) {
                return Err(format!("预览文件已有外部改动，已阻止验收 · {name}"));
            }
        }
        let mut applied: Vec<String> = Vec::new();
        for (name, path, temp) in prepared {
            let result = self.unchanged(name).and_then(|_| {
                let result = if self.base[name].is_some() {
                    temp.persist(&path)
                } else {
                    temp.persist_noclobber(&path)
                };
                result.map(|_| ()).map_err(|_| format!("写入失败 · {name}"))
            });
            if let Err(err) = result {
                let mut conflicts = vec![];
                for p in applied.iter().rev() {
                    if self.undo_one(p).is_err() {
                        conflicts.push(p.as_str())
                    }
                }
                return Err(if conflicts.is_empty() {
                    err
                } else {
                    format!("{err}。下列文件需手动复核 · {}", conflicts.join("、"))
                });
            }
            applied.push(name.clone())
        }
        Ok(())
    }
    /// Materialize the current candidate overlay into the project so a user
    /// can inspect the real result before final acceptance. This is only
    /// callable for already-authorized write tasks and keeps an in-memory
    /// backup for cancel/failure rollback.
    pub fn preview_apply(&mut self, spec: &Spec, tasks: &[Task]) -> Res<()> {
        if root(&spec.root)? != self.root {
            return Err("项目位置已改变，请重新选择。".into());
        }
        let mut prepared = Vec::new();
        for (name, a) in &self.changes {
            if !tasks.iter().any(|t| {
                t.enabled && self.author_ok(spec,t,a)
                    && t.writes.contains(name)
                    && spec
                        .permitted(t)
                        .is_ok_and(|p| p.min(access(&spec.rules, name)) >= Access::Write
                            && (!external::absolute(name) || p == Access::Full))
            }) {
                return Err(format!("授权已失效 · {name}"));
            }
            let current = self.current(name).map_err(ActionError::into_message)?;
            if self.preview_backup.contains_key(name) {
                if !self.matches_candidate(name, current.as_deref()) {
                    return Err(format!("预览文件已有外部改动，已停止写入 · {name}"));
                }
                continue;
            }
            if !self.matches_base(name, current.as_deref()) {
                return Err(format!("文件已有外部改动，已阻止预览写入 · {name}"));
            }
            let path = self.file(name)?;
            let parent = path.parent().ok_or("目录不存在")?;
            fs::create_dir_all(parent).map_err(|_| format!("无法创建父目录 · {name}"))?;
            self.file(name)?;
            let mut temp = tempfile::NamedTempFile::new_in(parent)
                .map_err(|_| format!("目录不可写 · {name}"))?;
            temp.write_all(&self.disk_bytes(name, &a.bytes)?)
                .and_then(|_| temp.as_file().sync_all())
                .map_err(|_| format!("无法暂存文件 · {name}"))?;
            if let Ok(meta) = fs::metadata(&path) {
                if meta.permissions().readonly() {
                    return Err(format!("磁盘文件为只读 · {name}"));
                }
                temp.as_file()
                    .set_permissions(meta.permissions())
                    .map_err(|_| "无法保留文件属性")?;
            }
            prepared.push((name.clone(), path, temp));
        }
        for (name, path, temp) in prepared {
            let result = self.unchanged(&name).and_then(|_| {
                let written = if self.base[&name].is_some() {
                    temp.persist(&path)
                } else {
                    temp.persist_noclobber(&path)
                };
                written.map(|_| ()).map_err(|_| format!("无法写入本地预览 · {name}"))
            });
            if let Err(error) = result {
                self.rollback_preview()?;
                return Err(error);
            }
            self.preview_backup
                .insert(name.clone(), self.base[&name].clone());
        }
        Ok(())
    }
    fn restore_preview(&self, name: &str) -> Res<()> {
        let path = self.file(name)?;
        if !self.matches_candidate(name, fs::read(&path).ok().as_deref()) {
            return Err("预览文件已被外部修改".into());
        }
        match self.preview_backup.get(name).cloned().flatten() {
            None => fs::remove_file(path).map_err(|_| "回退本地预览新增文件失败".to_owned()),
            Some(old) => {
                let mut f = tempfile::NamedTempFile::new_in(path.parent().ok_or("无父目录")?)
                    .map_err(|_| "备份失败")?;
                f.write_all(&self.disk_bytes(name, &old)?).map_err(|_| "回退本地预览失败")?;
                f.persist(path).map_err(|_| "还原本地预览失败")?;
                Ok(())
            }
        }
    }
    pub fn rollback_preview(&mut self) -> Res<()> {
        let names = self.preview_backup.keys().cloned().collect::<Vec<_>>();
        // Preflight the whole set first: on a conflict preserve the scene.
        for name in &names {
            let path = self.file(name)?;
            if !self.matches_candidate(name, fs::read(&path).ok().as_deref()) {
                return Err(format!("预览文件已被外部修改，需手动核对 · {name}"));
            }
        }
        let mut errors = Vec::new();
        for name in names.iter().rev() {
            if let Err(err) = self.restore_preview(name) {
                errors.push(format!("{name}：{err}"));
            } else {
                self.preview_backup.remove(name);
            }
        }
        if errors.is_empty() {
            self.preview_backup.clear();
            Ok(())
        } else {
            Err(format!("部分预览文件未能回滚 · {}", errors.join("、")))
        }
    }
    pub fn keep_preview(&mut self) {
        self.preview_backup.clear();
    }
    fn undo_one(&self, name: &str) -> Res<()> {
        let path = self.file(name)?;
        if !self.matches_candidate(name, fs::read(&path).ok().as_deref()) {
            return Err("文件已被外部修改".into());
        }
        match &self.base[name] {
            None => fs::remove_file(path).map_err(|_| "回退本轮新增文件失败".to_owned()),
            Some(old) => {
                let mut f = tempfile::NamedTempFile::new_in(path.parent().ok_or("无父目录")?)
                    .map_err(|_| "备份失败")?;
                f.write_all(&self.disk_bytes(name, old)?).map_err(|_| "回退失败")?;
                f.persist(path).map_err(|_| "还原失败")?;
                Ok(())
            }
        }
    }
}
