import type { Project, SessionDirectory } from "./types";

/** 展示层虚拟分组的稳定键；它不是项目 ID，也不对应磁盘目录或持久化记录。 */
export const DEFAULT_PROJECT_GROUP_ID = "virtual:default-project";
export const DEFAULT_PROJECT_GROUP_NAME = "默认项目";

/**
 * 会话侧栏使用的展示分组。
 * sessions 保留调用方传入的原对象和原顺序，不会复制、迁移或改写会话数据。
 */
export interface SessionDirectoryGroup<T> {
  id: string;
  name: string;
  projectId?: string;
  project?: Project;
  sessions: T[];
  virtual: boolean;
}

/**
 * 将会话按 projectId 归入展示分组。
 * 没有 projectId 的会话只进入虚拟默认组，不会创建 Project 或目录。
 * 所有真实项目组使用独立的 project: 命名空间，避免与虚拟组键冲突。
 */
export function groupSessionsByProject<T extends { projectId?: string | null }>(
  sessions: readonly T[],
  projects: readonly Project[] = [],
): SessionDirectoryGroup<T>[] {
  const groups = new Map<string, SessionDirectoryGroup<T>>();

  for (const session of sessions) {
    const projectId = session.projectId || undefined;
    const project = projectId ? projects.find((candidate) => candidate.id === projectId) : undefined;
    const groupId = projectId ? `project:${projectId}` : DEFAULT_PROJECT_GROUP_ID;
    let group = groups.get(groupId);

    if (!group) {
      group = projectId
        ? {
            id: groupId,
            name: project?.name ?? projectId,
            projectId,
            ...(project ? { project } : {}),
            sessions: [],
            virtual: false,
          }
        : {
            id: DEFAULT_PROJECT_GROUP_ID,
            name: DEFAULT_PROJECT_GROUP_NAME,
            sessions: [],
            virtual: true,
          };
      groups.set(groupId, group);
    }

    group.sessions.push(session);
  }

  return [...groups.values()];
}

function normalizePath(path: string): string {
  const slashes = path.replace(/\\/g, "/");
  const normalized = slashes.replace(/\/+$/, "") || (slashes.startsWith("/") ? "/" : "");
  return /^[A-Za-z]:/.test(path) || path.startsWith("\\\\") ? normalized.toLowerCase() : normalized;
}

/** 按最终目录重新计算项目归属，临时目录不携带之前的 projectId。 */
export function resolveSessionDirectory(path: string, projects: readonly Project[], currentProjectId?: string | null): SessionDirectory {
  const normalized = normalizePath(path);
  let match: { project: Project; root: string } | undefined;
  for (const project of projects) {
    if (project.archivedAt != null) continue;
    const root = normalizePath(project.path);
    const scopedSubdirectory = project.id === currentProjectId && normalized.startsWith(root === "/" ? root : `${root}/`);
    if (root && (normalized === root || scopedSubdirectory) && (!match || root.length > match.root.length)) {
      match = { project, root };
    }
  }
  if (match) return normalized === match.root ? match.project : { id: match.project.id, name: match.project.name, path };
  return { path, name: path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path };
}
