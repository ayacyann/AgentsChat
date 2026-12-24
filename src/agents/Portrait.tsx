import { brandBadges } from "./brandBadges";
import { families, familyFor, type Family, type Mood } from "./catalog";
import type { Route } from "./Routes";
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
  route: Pick<Route, "model" | "family">;
  size?: number;
  mood?: Mood;
}) {
  const family = route.family || familyFor(route.model);
  const url = avatarFor(family, mood);
  const title = family ? families[family].name : route.model;
  if (url && family)
    return (
      <span
        className="portrait"
        data-family={family}
        data-small={size <= 36}
        style={{ width: size, height: size }}
        title={title}
      >
        <img className="face" draggable={false} alt={title} src={url} />
        <span className="brand-badge" aria-hidden="true">
          <img src={brandBadges[family]} draggable={false} alt="" />
        </span>
      </span>
    );
  const hash = Array.from(route.model).reduce(
    (h, c) => (h * 31 + c.charCodeAt(0)) >>> 0,
    7,
  );
  const hue =
    family === "glm"
      ? 168
      : family === "kimi"
        ? 228
        : family === "qwen"
          ? 268
          : hash % 360;
  return (
    <svg
      className="portrait"
      role="img"
      aria-label={title}
      width={size}
      height={size}
      viewBox="0 0 96 96"
      style={{ background: "white" }}
    >
      <g transform="rotate(19 43 51)">
        <path
          d="M2 96V46Q0 6 40 6Q81 4 79 45L90 102"
          fill={"hsl(" + hue + " 55% 66%)"}
        />
        <ellipse cx="41" cy="53" rx="33" ry="26" fill="#ffece6" />
        <path
          d="M6 56Q5 16 38 15Q78 15 76 57L52 35L56 49Q39 45 31 30L18 46L15 39Z"
          fill={"hsl(" + hue + " 62% 73%)"}
        />
        {[27, 55].map((x) => (
          <g key={x}>
            <rect
              x={x - 3}
              y="45"
              width="6"
              height="15"
              rx="3"
              fill="#29252b"
            />
            <ellipse
              cx={x === 27 ? 20 : 62}
              cy="63"
              rx="6"
              ry="3"
              fill="#ffcbc1"
            />
          </g>
        ))}
        <path
          d="M69 16L78 28L69 40L60 28Z"
          fill="#ebfff6"
          stroke="#6695b4"
          strokeWidth="2"
        />
      </g>
    </svg>
  );
}
