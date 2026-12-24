import { useState } from "react";
import { families, familyIds, type Family } from "./catalog";
import { avatarFor, Portrait } from "./Portrait";
import {
  defaultTitle,
  describeRoute,
  type Preferences,
  type Route,
} from "./engines";

export function RouteAppearance({
  routes,
  custom,
  busy,
  draft,
  edit,
  remove,
  choose,
}: {
  routes: Route[];
  custom: Route[];
  busy: boolean;
  draft: Preferences;
  edit: (prefs: Preferences) => void;
  remove: (route: Route) => Promise<void>;
  choose: (family: Family) => void;
}) {
  const [showArt, setShowArt] = useState(false);
  return (
    <div className="appearance">
      <div className="gallery-heading">
        <h3>模型形象</h3>
        <button
          aria-controls="model-portraits"
          aria-expanded={showArt}
          onClick={() => setShowArt(!showArt)}
        >
          {showArt ? "返回圆形头像" : "查看原画"}
        </button>
      </div>
      <small>
        点击头像为新通道预选形象和执行方式。地址、模型 ID 和密钥需另行填写。
      </small>
      <div id="model-portraits" className={showArt ? "gallery art" : "gallery"}>
        {familyIds.map((id) => (
          <button
            key={id}
            aria-label={families[id].name}
            title={families[id].protocol}
            onClick={() => choose(id)}
          >
            {showArt && avatarFor(id) ? (
              <img
                className="artwork"
                alt={families[id].name}
                src={avatarFor(id)}
              />
            ) : (
              <Portrait route={{ model: id, family: id }} size={64} />
            )}
            <small>{families[id].name}</small>
          </button>
        ))}
      </div>
      <h3>模型显示名称</h3>
      <small>留空恢复默认名称。头像和显示名不会修改真实模型 ID。</small>
      {routes.map((r) => (
        <div key={r.id} className="route-edit">
          <div className="saved">
            <Portrait route={{ ...r, ...draft[r.id] }} size={36} />
            <span>
              {describeRoute(r)} ·{" "}
              {r.model === "@default" ? "客户端默认" : r.model}
            </span>
            {custom.some((c) => c.id === r.id) && (
              <button
                disabled={busy}
                onClick={async () => {
                  if (
                    !confirm("删除此配置和凭据？使用它的历史会话将只可查看。")
                  )
                    return;
                  await remove(r);
                }}
              >
                删除
              </button>
            )}
          </div>
          <div className="fields">
            <input
              aria-label={"显示名 " + r.id}
              maxLength={48}
              placeholder={defaultTitle(r)}
              value={draft[r.id]?.displayName ?? r.displayName ?? ""}
              onChange={(e) =>
                edit({
                  ...draft,
                  [r.id]: { ...draft[r.id], displayName: e.target.value },
                })
              }
            />
            <select
              aria-label={"头像 " + r.id}
              value={draft[r.id]?.family ?? r.family ?? ""}
              onChange={(e) =>
                edit({
                  ...draft,
                  [r.id]: {
                    ...draft[r.id],
                    family: e.target.value as Family,
                  },
                })
              }
            >
              <option value="">自动识别</option>
              {familyIds.map((k) => (
                <option value={k} key={k}>
                  {families[k].name}
                </option>
              ))}
            </select>
          </div>
        </div>
      ))}
    </div>
  );
}
