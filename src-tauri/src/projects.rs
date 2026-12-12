use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, ensure, Context, Result};
use serde::{Deserialize, Serialize};

const PROJECTS_VERSION: u32 = 1;
static STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// 项目徽标配色板：按创建顺序循环取用，用户无需关心配色。
pub const BADGE_PALETTE: [&str; 8] = [
    "#5b8def", "#9b6dd6", "#4caf7d", "#e0a458", "#e06c75", "#56b6c2", "#d65f9e", "#7c8cff",
];

/// Local directory registered for session grouping and project management.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    pub badge_color: String,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_opened_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) launch: Option<crate::project_preview::PreviewConfig>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ProjectEdit {
    Directory { path: String },
    Archive { archived: bool },
    Launch { config: Option<crate::project_preview::PreviewConfig> },
    Opened,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProjectsFile {
    version: u32,
    projects: Vec<Project>,
}

impl Default for ProjectsFile {
    fn default() -> Self {
        Self {
            version: PROJECTS_VERSION,
            projects: Vec::new(),
        }
    }
}

pub fn projects_path() -> Result<PathBuf> {
    Ok(crate::providers::config_dir()?.join("projects.json"))
}

fn load_from(path: &std::path::Path) -> Result<ProjectsFile> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(ProjectsFile::default());
        }
        Err(error) => return Err(error).with_context(|| format!("读取项目配置失败: {}", path.display())),
    };
    serde_json::from_str(&raw).with_context(|| format!("解析项目配置失败: {}", path.display()))
}

fn save_to(path: &std::path::Path, file: &ProjectsFile) -> Result<()> {
    let json = serde_json::to_string_pretty(file)?;
    crate::providers::write_atomic(path, json.as_bytes())
        .with_context(|| format!("写入项目配置失败: {}", path.display()))
}

pub fn list() -> Result<Vec<Project>> {
    list_at(&projects_path()?)
}

pub(crate) fn list_at(path: &Path) -> Result<Vec<Project>> { Ok(load_from(path)?.projects) }

pub fn get(id: &str) -> Result<Option<Project>> {
    get_at(&projects_path()?, id)
}

pub(crate) fn get_at(path: &Path, id: &str) -> Result<Option<Project>> {
    Ok(load_from(path)?.projects.into_iter().find(|project| project.id == id))
}
/// 目录 basename 作为默认项目名；取不到（如盘符根目录）回退完整路径。
fn default_name(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    trimmed
        .rsplit(['/', '\\'])
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or(path)
        .to_string()
}

fn checked_directory(value: &str) -> Result<PathBuf> {
    let path = Path::new(value);
    ensure!(path.is_absolute(), "请选择本地项目的绝对目录");
    let resolved = path.canonicalize().with_context(|| format!("项目目录不可访问: {value}"))?;
    ensure!(resolved.is_dir(), "项目目录不是文件夹: {value}");
    Ok(resolved)
}

fn ensure_unique_directory(projects: &[Project], id: Option<&str>, path: &Path) -> Result<()> {
    ensure!(!projects.iter().any(|project|
        Some(project.id.as_str()) != id
            && Path::new(&project.path).canonicalize().is_ok_and(|existing| existing == path)
    ), "该目录已添加为项目");
    Ok(())
}

type LockedFile = (std::sync::MutexGuard<'static, ()>, ProjectsFile);

fn locked_file(path: &Path) -> Result<LockedFile> {
    let guard = STORE_LOCK.lock().map_err(|_| anyhow!("项目配置锁不可用"))?;
    Ok((guard, load_from(path)?))
}

// Canonicalizing a disconnected directory can take seconds. Validate outside
// the write lock, then merge into the latest file. A concurrent move, archive,
// registration or deletion must invalidate the corresponding directory check.
fn checked_file(
    path: &Path,
    target: Option<&str>,
    mut validate: impl FnMut(&[Project]) -> Result<()>,
) -> Result<LockedFile> {
    let mut snapshot = load_from(path)?;
    loop {
        validate(&snapshot.projects)?;
        let (guard, latest) = locked_file(path)?;
        let relevant = |project: &&Project| target.is_none_or(|id| id == project.id);
        if snapshot.projects.iter().filter(relevant).map(directory_key)
            .eq(latest.projects.iter().filter(relevant).map(directory_key)) {
            return Ok((guard, latest));
        }
        drop(guard);
        snapshot = latest;
    }
}

fn directory_key(project: &Project) -> (&str, &str, Option<u64>) {
    (&project.id, &project.path, project.archived_at)
}

fn create_at(path: &std::path::Path, name: Option<&str>, dir: &str) -> Result<Project> {
    let dir = dir.trim();
    if dir.is_empty() {
        return Err(anyhow!("项目目录不能为空"));
    }
    let dir_path = std::path::Path::new(dir);
    if !dir_path.is_dir() {
        return Err(anyhow!("项目目录不存在: {dir}"));
    }
    let name = name
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| default_name(dir));

    let (_guard, mut file) = checked_file(path, None, |projects| {
        ensure_unique_directory(projects, None, &checked_directory(dir)?)
    })?;
    let now = now_millis();
    let project = Project {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        path: dir.to_string(),
        badge_color: BADGE_PALETTE[file.projects.len() % BADGE_PALETTE.len()].to_string(),
        created_at: now,
        updated_at: now,
        archived_at: None,
        last_opened_at: None,
        launch: None,
    };
    file.projects.push(project.clone());
    save_to(path, &file)?;
    Ok(project)
}

pub fn create(name: Option<&str>, dir: &str) -> Result<Project> {
    create_at(&projects_path()?, name, dir)
}

fn update_at(
    path: &std::path::Path,
    id: &str,
    name: Option<&str>,
    badge_color: Option<&str>,
) -> Result<Project> {
    let (_guard, mut file) = locked_file(path)?;
    let project = file
        .projects
        .iter_mut()
        .find(|project| project.id == id)
        .ok_or_else(|| anyhow!("未找到项目: {id}"))?;
    if let Some(name) = name.map(str::trim).filter(|value| !value.is_empty()) {
        project.name = name.to_string();
    }
    if let Some(color) = badge_color.map(str::trim).filter(|value| !value.is_empty()) {
        project.badge_color = color.to_string();
    }
    project.updated_at = now_millis();
    let updated = project.clone();
    save_to(path, &file)?;
    Ok(updated)
}

pub fn update(id: &str, name: Option<&str>, badge_color: Option<&str>) -> Result<Project> {
    update_at(&projects_path()?, id, name, badge_color)
}

pub(crate) fn edit_at(file_path: &Path, id: &str, edit: ProjectEdit) -> Result<Project> {
    let find = |projects: &[Project]| projects.iter().position(|project| project.id == id)
        .with_context(|| format!("未找到项目: {id}"));
    let (_guard, mut file) = match &edit {
        ProjectEdit::Directory { path } => checked_file(file_path, None, |projects| {
            find(projects)?;
            ensure_unique_directory(projects, Some(id), &checked_directory(path.trim())?)
        })?,
        ProjectEdit::Launch { config: Some(config) } => checked_file(file_path, Some(id), |projects| {
            config.validate(Path::new(&projects[find(projects)?].path))?;
            Ok(())
        })?,
        ProjectEdit::Opened => checked_file(file_path, Some(id), |projects| {
            let project = &projects[find(projects)?];
            ensure!(project.archived_at.is_none(), "请先恢复已归档的项目");
            checked_directory(&project.path)?;
            Ok(())
        })?,
        ProjectEdit::Archive { .. } | ProjectEdit::Launch { config: None } => locked_file(file_path)?,
    };
    let index = find(&file.projects)?;
    let project = &mut file.projects[index];
    match edit {
        ProjectEdit::Directory { path } => project.path = path.trim().to_owned(),
        ProjectEdit::Archive { archived } => project.archived_at = archived.then(now_millis),
        ProjectEdit::Launch { config } => project.launch = config,
        ProjectEdit::Opened => project.last_opened_at = Some(now_millis()),
    }
    project.updated_at = now_millis();
    let updated = project.clone();
    save_to(file_path, &file)?;
    Ok(updated)
}

pub(crate) fn edit(id: &str, edit: ProjectEdit) -> Result<Project> {
    edit_at(&projects_path()?, id, edit)
}

fn delete_at(path: &std::path::Path, id: &str) -> Result<()> {
    let (_guard, mut file) = locked_file(path)?;
    let before = file.projects.len();
    file.projects.retain(|project| project.id != id);
    if file.projects.len() == before {
        return Err(anyhow!("未找到项目: {id}"));
    }
    save_to(path, &file)
}

/// 删除项目只解除分组归属，不触碰目录与会话本体
/// （会话的 project_id 由调用方经 SessionManager::clear_project 清理）。
pub fn delete(id: &str) -> Result<()> {
    delete_at(&projects_path()?, id)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directory_validation_allows_concurrent_writes_and_rechecks_moved_projects() {
        let root = tempfile::tempdir().unwrap();
        let store = root.path().join("projects.json");
        let moved = root.path().join("moved");
        fs::create_dir(&moved).unwrap();
        let project = create_at(&store, Some("original"), root.path().to_str().unwrap()).unwrap();
        let id = project.id.as_str();
        let timeout = std::time::Duration::from_secs(5);
        std::thread::scope(|scope| {
            let (start, ready) = std::sync::mpsc::channel();
            let (resume, wait) = std::sync::mpsc::channel();
            let file = &store;
            let check = scope.spawn(move || {
                let mut inspected = Vec::new();
                let (_guard, current) = checked_file(file, Some(id), |projects| {
                    if inspected.is_empty() {
                        start.send(())?;
                        wait.recv_timeout(timeout)?;
                    }
                    inspected.push(projects[0].path.clone());
                    Ok(())
                }).unwrap();
                (inspected, current.projects[0].clone())
            });
            ready.recv_timeout(timeout).unwrap();
            update_at(&store, id, Some("renamed"), None).unwrap();
            edit_at(&store, id, ProjectEdit::Directory { path: moved.display().to_string() }).unwrap();
            resume.send(()).unwrap();
            let (paths, latest) = check.join().unwrap();
            assert_eq!(paths, [project.path, moved.display().to_string()]);
            assert_eq!(latest.name, "renamed");
        });
    }

    #[test]
    fn concurrent_duplicate_registrations_only_save_one_project() {
        let root = tempfile::tempdir().unwrap();
        let store = root.path().join("projects.json");
        let directory = root.path().to_str().unwrap();
        let barrier = std::sync::Barrier::new(2);
        let register = || { barrier.wait(); create_at(&store, None, directory) };
        std::thread::scope(|scope| {
            let other = scope.spawn(register);
            let first = register();
            let second = other.join().unwrap();
            assert_ne!(first.is_ok(), second.is_ok());
            assert!(first.err().or_else(|| second.err()).unwrap().to_string().contains("已添加"));
        });
        assert_eq!(list_at(&store).unwrap().len(), 1);
    }

    #[test]
    fn audit_concurrent_project_creates_preserve_every_successful_write() {
        let root = test_dir("concurrent");
        let store = root.join("projects.json");
        let barrier = std::sync::Barrier::new(16);
        let dirs: Vec<_> = (0..16).map(|i| {
            let dir = root.join(format!("project-{i}"));
            fs::create_dir(&dir).unwrap();
            dir
        }).collect();
        let results = std::thread::scope(|scope| {
            let handles: Vec<_> = dirs.iter().map(|dir| {
                let barrier = &barrier;
                let store = &store;
                scope.spawn(move || { barrier.wait(); create_at(store, None, dir.to_str().unwrap()) })
            }).collect();
            handles.into_iter().map(|handle| handle.join().unwrap()).collect::<Vec<_>>()
        });
        let stored = load_from(&store);
        fs::remove_dir_all(root).unwrap();
        assert!(results.iter().all(Result::is_ok), "concurrent saves failed: {results:?}");
        assert_eq!(stored.unwrap().projects.len(), 16, "successful saves must not overwrite other projects");
    }

    fn test_dir(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "crewvela-projects-{name}-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn create_uses_dir_basename_and_cycles_palette() {
        let root = test_dir("create");
        let store = root.join("projects.json");
        let dir_a = root.join("alpha");
        let dir_b = root.join("beta");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();

        let first = create_at(&store, None, dir_a.to_str().unwrap()).unwrap();
        assert_eq!(first.name, "alpha");
        assert_eq!(first.badge_color, BADGE_PALETTE[0]);

        let second = create_at(&store, Some(" 自定义名字 "), dir_b.to_str().unwrap()).unwrap();
        assert_eq!(second.name, "自定义名字");
        assert_eq!(second.badge_color, BADGE_PALETTE[1]);

        let listed = load_from(&store).unwrap().projects;
        assert_eq!(listed.len(), 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn create_rejects_duplicate_and_missing_dirs() {
        let root = test_dir("reject");
        let store = root.join("projects.json");
        let dir = root.join("demo");
        fs::create_dir_all(&dir).unwrap();

        create_at(&store, None, dir.to_str().unwrap()).unwrap();
        let duplicated = create_at(&store, None, dir.to_str().unwrap()).unwrap_err();
        assert!(duplicated.to_string().contains("已添加为项目"));

        let missing = root.join("not-exists");
        let err = create_at(&store, None, missing.to_str().unwrap()).unwrap_err();
        assert!(err.to_string().contains("不存在"));

        assert!(create_at(&store, None, "   ").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn update_renames_and_recolors() {
        let root = test_dir("update");
        let store = root.join("projects.json");
        let dir = root.join("demo");
        fs::create_dir_all(&dir).unwrap();
        let project = create_at(&store, None, dir.to_str().unwrap()).unwrap();

        let updated = update_at(&store, &project.id, Some("新名字"), Some("#123456")).unwrap();
        assert_eq!(updated.name, "新名字");
        assert_eq!(updated.badge_color, "#123456");
        assert!(updated.updated_at >= project.updated_at);

        // 空值不覆盖既有字段
        let untouched = update_at(&store, &project.id, Some("  "), None).unwrap();
        assert_eq!(untouched.name, "新名字");
        assert_eq!(untouched.badge_color, "#123456");

        assert!(update_at(&store, "unknown-id", Some("x"), None).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn project_management_persists_edits_under_the_original_id() {
        let root = test_dir("management");
        let store = root.join("projects.json");
        let original = root.join("original");
        let moved = root.join("moved");
        fs::create_dir(&original).unwrap();
        fs::create_dir_all(moved.join("apps/web")).unwrap();
        let project = create_at(&store, Some("Demo"), original.to_str().unwrap()).unwrap();
        let id = &project.id;
        assert!(project.archived_at.is_none() && project.launch.is_none());
        assert!(edit_at(&store, id, ProjectEdit::Directory { path: root.join("missing").display().to_string() }).is_err());
        assert_eq!(load_from(&store).unwrap().projects[0].path, project.path);
        edit_at(&store, id, ProjectEdit::Directory { path: moved.display().to_string() }).unwrap();
        let config = serde_json::from_value(serde_json::json!({
            "program": "npm", "args": ["run", "dev"], "workingDirectory": "apps/web", "url": "http://127.0.0.1:5173/"
        })).unwrap();
        edit_at(&store, id, ProjectEdit::Launch { config: Some(config) }).unwrap();
        edit_at(&store, id, ProjectEdit::Archive { archived: true }).unwrap();
        assert!(edit_at(&store, id, ProjectEdit::Opened).is_err());
        edit_at(&store, id, ProjectEdit::Archive { archived: false }).unwrap();
        edit_at(&store, id, ProjectEdit::Opened).unwrap();
        let saved = load_from(&store).unwrap().projects.pop().unwrap();
        assert_eq!(saved.id, *id);
        assert_eq!(Path::new(&saved.path), moved);
        assert!(saved.archived_at.is_none() && saved.last_opened_at.is_some() && saved.launch.is_some());
        assert!(original.is_dir() && moved.is_dir());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn delete_removes_project_and_survives_reopen() {
        let root = test_dir("delete");
        let store = root.join("projects.json");
        let dir = root.join("demo");
        fs::create_dir_all(&dir).unwrap();
        let project = create_at(&store, None, dir.to_str().unwrap()).unwrap();

        delete_at(&store, &project.id).unwrap();
        assert!(load_from(&store).unwrap().projects.is_empty());
        assert!(delete_at(&store, &project.id).is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
