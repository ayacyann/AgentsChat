import { useState, type ReactNode } from "react";
import {
  ArrowsClockwise, CaretRight, FolderOpen, Heartbeat, ImageSquare, ListNumbers, Palette, Plugs,
  ShieldCheck, SidebarSimple, SlidersHorizontal, UsersThree, TreeStructure,
} from "@phosphor-icons/react";
import { useMonitorSettings } from "./Monitor";
import { loadPlannerImages, savePlannerImages } from "./pictures";
import { sameConnection, type Route } from "./engines";
import { FlowEditor, SchedulingFields, Settings, type Tab } from "./projects/Editors";
import { ProjectConfigSheet } from "./projects/Folders";
import { Sheet } from "./projects/Theme";
import {
  checks, ended, isDiagnostic, levels, owner, projectDefault, promoteMember, readStorage,
  type Config, type Flow, type Job, type Project,
} from "./projects/schema";
import { loadSchedulingDefaults, parseScheduling, schedulingDraft, schedulingKey } from "./projects/scheduling";
import "./settings-center.css";

const layoutKey = "agentschat.reading.1";
const layoutFields = [
  ["nav", "左侧栏宽度", 180, 420, 230, "像素"],
  ["pool", "模型池宽度", 260, 520, 310, "像素"],
  ["rooms", "每次显示的会话数", 1, 50, 5, "条"],
  ["lines", "长答复预览行数", 2, 10, 5, "行"],
] as const;
const validRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
export function loadReading() {
  const { rooms, lines } = readStorage(layoutKey, { rooms: 5, lines: 5 });
  return { rooms: validRange(rooms, 1, 50) ? rooms : 5, lines: validRange(lines, 2, 10) ? lines : 5 };
}
type Layout = ReturnType<typeof loadReading> & { nav: number; pool: number };

const pages = [
  ["tasks", "任务参数", ArrowsClockwise],
  ["project", "项目与模型", UsersThree],
  ["flows", "工作流", TreeStructure],
  ["layout", "界面与列表", SidebarSimple],
  ["more", "更多设置", SlidersHorizontal],
] as const;
type Page = typeof pages[number][0];

function LinkRow({ icon, title, detail, open }: {
  icon: ReactNode; title: string; detail: string; open: () => void;
}) {
  return <button type="button" className="setting-link" onClick={open} aria-label={title}>
    {icon}<span><b>{title}</b><small>{detail}</small></span><CaretRight size={15} />
  </button>;
}

export function SettingsCenter({ native, projects, active, job, workflow, workflows, custom, onCustom, routes,
  routeIssue, refresh, checking, update, layout, resize, theme, providers, sort, close }: {
  native: boolean;
  projects: Project[]; active?: Project; job?: Job; workflow?: Flow; workflows: Flow[];
  custom: Flow[]; onCustom: (next: Flow[]) => void;
  routes: Route[]; routeIssue: (route: Route) => string; refresh: () => void; checking: boolean;
  update: (project: Project) => void;
  layout: Layout; resize: (next: Layout) => void;
  theme: () => void; providers: () => void; sort: () => void; close: () => void;
}) {
  const monitor = useMonitorSettings();
  const [page, setPage] = useState<Page>(native ? "tasks" : "layout");
  const [target, select] = useState(active?.id ?? "");
  const project = projects.find(p => p.id === target);
  const current = project && project.id === active?.id;
  const flow = project && (current && workflow ? workflow : projectDefault(project, workflows));
  const snapshot = current && job && !ended(job.view) ? job : undefined;
  const [defaults] = useState(loadSchedulingDefaults);
  const [originalPlanner] = useState(loadPlannerImages);
  const [allowPlanner, setAllowPlanner] = useState(originalPlanner);
  const [schedule, edit] = useState(() => schedulingDraft(active?.config ?? defaults));
  const [sizes, changeSize] = useState(() => ({
    nav: String(layout.nav), pool: String(layout.pool), rooms: String(layout.rooms), lines: String(layout.lines),
  }));
  const [advanced, configure] = useState<{ tab: Tab | "folder"; draft: Config } | null>(null);
  const [template, selectTemplate] = useState<Flow | null>(null);
  const [pending, ask] = useState<(() => void) | null>(null);
  const [error, warn] = useState("");
  const parsed = parseScheduling(schedule);
  const badSize = layoutFields.find(([key, , min, max]) => !validRange(Number(sizes[key]), min, max));
  const scheduleChanged = JSON.stringify(schedule) !== JSON.stringify(schedulingDraft(project?.config ?? defaults));
  const layoutChanged = layoutFields.some(([key]) => Number(sizes[key]) !== layout[key]);
  const imageSettings = native && page === "more";
  const dirty = page === "tasks" ? scheduleChanged : page === "layout" ? layoutChanged :
    imageSettings && allowPlanner !== originalPlanner;
  const issue = page === "tasks" ? parsed.error : page === "layout" && badSize
    ? badSize[1] + "请填 " + badSize[2] + "–" + badSize[3] + " 之间的整数" : undefined;
  function navigate(go: () => void) {
    if (dirty) { ask(() => go); return; }
    warn("");
    go();
  }
  function setScope(id: string) {
    select(id);
    edit(schedulingDraft(projects.find(p => p.id === id)?.config ?? defaults));
  }
  function save() {
    try {
      if (page === "tasks" && parsed.value) {
        if (project) {
          // A job owns its own immutable spec. Only patch this project's future defaults.
          update({ ...project, config: { ...project.config, ...parsed.value } });
        } else {
          localStorage.setItem(schedulingKey, JSON.stringify(parsed.value));
        }
      } else if (page === "layout" && !badSize) {
        const rooms = Number(sizes.rooms), lines = Number(sizes.lines);
        localStorage.setItem(layoutKey, JSON.stringify({ rooms, lines }));
        resize({ nav: Number(sizes.nav), pool: Number(sizes.pool), rooms, lines });
      } else if (imageSettings) {
        savePlannerImages(allowPlanner);
      }
      close();
    } catch {
      warn("本机存储不可用，设置未保存。请检查可用空间。");
    }
  }
  if (template) {
    return <FlowEditor flow={template} custom={custom.includes(template)}
      close={() => selectTemplate(null)}
      save={next => {
        onCustom(next.id === template.id
          ? custom.map(f => f.id === next.id ? next : f)
          : [...custom, next]);
        selectTemplate(null);
      }}
      remove={() => {
        onCustom(custom.filter(f => f.id !== template.id));
        selectTemplate(null);
      }} />;
  }
  if (advanced && project && flow) {
    const done = (next: Project) => {
      update(next);
      edit(schedulingDraft(next.config));
      configure(null);
    };
    if (advanced.tab === "folder") {
      return <ProjectConfigSheet project={project} workflows={workflows} close={() => configure(null)} save={done} />;
    }
    const editAdvanced = (draft: Config) => configure({ ...advanced, draft });
    return <Settings tab={advanced.tab} draft={advanced.draft} edit={editAdvanced}
      promote={i => editAdvanced(promoteMember(advanced.draft, i))}
      options={routes} flow={flow} checking={checking} refresh={refresh}
      issue={route => routes.some(r => r.id === route.id && sameConnection(r, route))
        ? routeIssue(route) : "原通道已改变，请移除后重新选择"}
      close={() => configure(null)} save={config => done({ ...project, config })} />;
  }
  const open = (next: () => void) => navigate(() => { close(); next(); });
  const isForm = page === "tasks" || page === "layout" || imageSettings;
  return <Sheet title="设置" wide onClose={close} footer={pending ? <>
    <small role="alert">切换后会放弃当前未保存的更改。</small>
    <button type="button" onClick={() => ask(null)}>继续编辑</button>
    <button type="button" className="soft" onClick={() => {
      setScope(target);
      setAllowPlanner(originalPlanner);
      changeSize({ nav: String(layout.nav), pool: String(layout.pool), rooms: String(layout.rooms), lines: String(layout.lines) });
      ask(null); warn(""); pending();
    }}>放弃更改并切换</button>
  </> : <>
    {isForm && <button className="text-action reset-preferences" type="button" onClick={() => {
      if (page === "tasks") edit(schedulingDraft());
      else if (imageSettings) setAllowPlanner(true);
      else changeSize({ nav: "230", pool: "310", rooms: "5", lines: "5" });
    }}>恢复默认</button>}
    {(issue || error) && <small role="alert">{issue || error}</small>}
    <button type="button" className="soft" onClick={close}>{isForm ? "取消" : "关闭"}</button>
    {isForm && <button type="button" className="strong" disabled={!!issue} onClick={save}>保存设置</button>}
  </>}>
    <div className="segments sticky-tabs" aria-label="设置分类">
      {pages.map(([key, label, Icon]) => (native || key === "layout" || key === "more") &&
        <button key={key} type="button" aria-pressed={page === key} onClick={event => {
          if (key === page) return;
          const body = event.currentTarget.closest(".sheet-content");
          navigate(() => {
            if (key === "project" && !project && projects.length) setScope(projects[0].id);
            setPage(key);
            body?.scrollTo({ top: 0 });
          });
        }}><Icon />{label}</button>)}
    </div>
    <div className="settings-center">
      {(page === "tasks" || (page === "project" && projects.length > 0)) && <>
        <div className="settings-scope">
          <label>应用范围
            <select aria-label="应用范围" value={target} onChange={e => {
              const id = e.target.value;
              navigate(() => setScope(id));
            }}>
              {page === "tasks" && <option value="">新项目默认值</option>}
              {projects.map(p => <option key={p.id} value={p.id}>{p.id === active?.id ? "当前项目 · " : ""}{p.name}</option>)}
            </select>
          </label>
          <small>{project ? project.path : "仅用于以后首次打开的文件夹，已有项目和单独对话不受影响。"}</small>
        </div>
        {project && <p className="scope-note">
          {snapshot ? <>本轮{snapshot.spec.repair ? "回退 " + (snapshot.view.rollbackCount ?? 0) + " / " + (snapshot.view.maxRollback ?? snapshot.spec.maxRollback) : "未启用自动返工"}。本轮设置已固定。</> : null}
          保存后只影响此项目后续的新任务。{flow && isDiagnostic(flow) && "当前为诊断工作流，不自动返工或接管。"}
        </p>}
      </>}
      {page === "tasks" && <SchedulingFields draft={schedule} edit={edit}
        accounts={project && new Set(project.config.members.map(m => owner(m.route))).size} />}
      {page === "project" && (project && flow ? <div className="setting-links">
        <LinkRow title="模型池与主控" icon={<UsersThree />} open={() => configure({ tab: "members", draft: project.config })}
          detail={project.config.members.length + " 位成员 · 分工、思考等级、答复长度与单价"} />
        <LinkRow title="权限与测试" icon={<ShieldCheck />} open={() => configure({ tab: "access", draft: project.config })}
          detail={levels[project.config.permission] + " · " + checks[project.config.test] + " · 文件范围与模块规则"} />
        <LinkRow title="阶段与调度" icon={<ListNumbers />} open={() => configure({ tab: "routing", draft: project.config })}
          detail={flow.title + " · 阶段绑定、成员顺序与分组"} />
        <LinkRow title="项目基本设置" icon={<FolderOpen />} open={() => configure({ tab: "folder", draft: project.config })}
          detail="显示名称、默认工作流与项目权限" />
      </div> : <p className="scope-note">先打开项目，再设置模型、权限和工作流。可以在「任务参数」调整新项目默认值。</p>)}
      {page === "flows" && <>
        <p className="scope-note">内置工作流可另存为自定义模板。编辑共享模板会重置该模板的阶段绑定，已保存的会话保留原阶段。</p>
        <div className="setting-links">
          <LinkRow title="工作流排序" icon={<ListNumbers />} open={() => open(sort)}
            detail={"调整 " + workflows.length + " 个工作流的显示顺序"} />
          {workflows.map(f => <LinkRow key={f.id} title={f.title} icon={<TreeStructure />}
            open={() => selectTemplate(f)}
            detail={(custom.includes(f) ? "编辑自定义模板" : "基于内置模板新建") + " · " + f.stages.length + " 个阶段 · " + f.description} />)}
        </div>
      </>}
      {page === "layout" && <>
        <p className="scope-note">适用于本机所有会话。侧栏可拖动调整，窗口变窄时会临时缩小，拉宽后恢复。</p>
        <div className="layout-fields">
          {layoutFields.map(([key, title, min, max, standard, unit]) =>
            <label key={key}>{title}
              <input type="number" inputMode="numeric" min={min} max={max} step={1}
                aria-label={title} value={sizes[key]} aria-invalid={!validRange(Number(sizes[key]), min, max)}
                onChange={e => changeSize({ ...sizes, [key]: e.target.value })} />
              <small>{min}–{max} {unit}，默认 {standard}</small>
            </label>)}
        </div>
        <p className="caption">收起项目或重启后，最近会话回到第一批。预览行数只影响收起的长答复，展开后保留完整内容。</p>
      </>}
      {page === "more" && <div className="setting-links">
        {native && <label className="setting-link planner-images-setting">
          <ImageSquare />
          <span><b>编排不支持图片时使用规划主模型</b>
            <small>适用于本机所有 Antigravity 编排会话。优先使用编排模式，无法使用时由客户端指定的规划主模型按原思考等级直接处理图片。关闭后只允许编排模式接收图片。</small>
          </span>
          <input type="checkbox" aria-label="编排不支持图片时使用规划主模型" checked={allowPlanner}
            onChange={event => setAllowPlanner(event.currentTarget.checked)} />
        </label>}
        {native && <LinkRow title="心跳与输出" icon={<Heartbeat />} open={() => open(monitor.configure)}
          detail={"每 " + monitor.options.interval + " 秒检查 · 主动汇报、无输出提醒与流式输出"} />}
        <LinkRow title="外观与配色" icon={<Palette />} open={() => open(theme)} detail="主题、配色、用户名称与头像" />
        {native && <LinkRow title="配置供应商与客户端" icon={<Plugs />} open={() => open(providers)}
          detail="连接、可用模型、显示名称与通道测试" />}
      </div>}
    </div>
  </Sheet>;
}
