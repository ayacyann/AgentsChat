import { useEffect, useState } from "react";
import appIcon from "../../src-tauri/agentschat-icons/128x128.png";
import { brandBadges } from "./brandBadges";
import { clientIcons } from "./clientIcons";
import { displayRouteTitle, labels, portraitFamily } from "./engines";
import { families, type Family, type Mood } from "./catalog";
import type { Route } from "./engines";
const files = import.meta.glob<string>(
  "../assets/characters/*.{jpg,png,webp}",
  { eager: true, query: "?url", import: "default" },
);
export function avatarFor(family: Family | undefined, mood: Mood = "default") {
  if (!family) return;
  for (const base of [family + "-" + mood, family]) {
    for (const ext of ["webp", "png", "jpg"]) {
      const url = files["../assets/characters/" + base + "." + ext];
      if (url) return url;
    }
  }
}
export function Portrait({
  route,
  size = 50,
  mood = "default",
}: {
  route: Pick<Route, "model" | "family" | "displayName"> &
    Partial<Pick<Route, "engine" | "provider" | "id">>;
  size?: number;
  mood?: Mood;
}) {
  const family = portraitFamily(route);
  const url = avatarFor(family, mood);
  const [failed, setFailed] = useState<string>();
  const hasArt = !!family && !!url && url !== failed;
  const client =
    route.engine && route.engine !== "direct" ? route.engine : undefined;
  const title = hasArt
    ? families[family].name
    : route.model === "@default" && client
      ? labels[client]
      : displayRouteTitle(route as Route);
  const badge = family
    ? brandBadges[family]
    : client
      ? clientIcons[client]
      : undefined;
  return (
    <span
      className="portrait"
      data-family={hasArt ? family : undefined}
      data-placeholder={hasArt ? undefined : "app"}
      data-small={size <= 36}
      style={{ width: size, height: size }}
      title={title}
    >
      <img
        key={hasArt ? url : appIcon}
        className="face"
        onLoad={(e) => {
          e.currentTarget.dataset.ready = "true";
        }}
        draggable={false}
        alt={title}
        decoding={family === "hunyuan" || !hasArt ? "sync" : "async"}
        src={hasArt ? url : appIcon}
        onError={hasArt ? () => setFailed(url) : undefined}
      />
      {badge && (
        <span className="brand-badge" aria-hidden="true">
          <img src={badge} draggable={false} alt="" />
        </span>
      )}
    </span>
  );
}

/**
 * The user's avatar is deliberately kept separate from model portraits.  A
 * blank value always falls back to the packaged application mark so a custom
 * avatar can never leave an empty speaker in a restored conversation.
 */
export function UserPortrait({
  src,
  size = 46,
  label = "用户",
}: {
  src?: string;
  size?: number;
  label?: string;
}) {
  const [failed, setFailed] = useState(false);
  const image = src || appIcon;
  useEffect(() => setFailed(false), [image]);
  const safe = failed ? appIcon : image;
  return (
    <span
      className="user-portrait"
      style={{ width: size, height: size }}
      title={label}
      data-placeholder={safe === appIcon ? "app" : undefined}
    >
      <img
        className="face"
        src={safe}
        alt={label}
        draggable={false}
        decoding="sync"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
