import type { CSSProperties } from "react";

// WebView2 can compile a separate shader for each gradient/clip combination on
// the first visit. Rasterize the small, reusable colour fields once per palette.
// Keep text, outlines, animation and input targets at the display resolution.
function texture(size: number, draw: (ctx: CanvasRenderingContext2D) => void): string | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.scale(size, size);
  draw(ctx);
  const data = canvas.toDataURL();
  return data === "data:," ? undefined : `url(${data})`;
}

function diagonal(ctx: CanvasRenderingContext2D, from: string, to: string, middle?: string) {
  const fill = ctx.createLinearGradient(0, 0, 1, 1);
  fill.addColorStop(0, from);
  if (middle) fill.addColorStop(0.55, middle);
  fill.addColorStop(1, to);
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 1, 1);
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  fill.addColorStop(0, color);
  fill.addColorStop(1, "transparent");
  ctx.fillStyle = fill;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

let lampMasks: CSSProperties | undefined;
export function sidebarLampMasks(): CSSProperties {
  return lampMasks ??= {
    "--sidebar-lamp": texture(80, ctx => glow(ctx, 0.5, 0, 0.41, 0.56, "#000")),
    "--preview-spot": texture(64, ctx => glow(ctx, 0.5, 0.5, 0.5, 0.5, "#000")),
  } as CSSProperties;
}

let swatches: CSSProperties | undefined;
export function appearanceSwatches(): CSSProperties {
  if (swatches) return swatches;
  const chip = (from: string, to: string, middle?: string) =>
    texture(16, ctx => diagonal(ctx, from, to, middle));
  swatches = {
    ...sidebarLampMasks(),
    "--preview-violet": chip("#d97757", "#7c3aed"),
    "--preview-blue": chip("#3ebac6", "#2563eb"),
    "--preview-pink": chip("#9b7af0", "#ec4899"),
    "--preview-green": chip("#47be72", "#0d9488"),
    "--preview-orange": chip("#e2a336", "#ea580c"),
    "--preview-gallery": chip("#d97757", "#47be72", "#7c3aed"),
    "--preview-photo": chip("#3ebac6", "#47be72"),
    "--preview-lamp": texture(48, ctx => glow(ctx, 0.5, 0, 0.54, 1.08, "#000")),
  } as CSSProperties;
  return swatches;
}

let shade: CSSProperties | undefined;
export function projectCoverShade(): CSSProperties {
  return shade ??= {
    backgroundImage: texture(64, ctx => {
      const fill = ctx.createLinearGradient(0, 0, 0, 1);
      fill.addColorStop(0, "rgba(0,0,0,.06)");
      fill.addColorStop(0.46, "rgba(0,0,0,.16)");
      fill.addColorStop(1, "rgba(0,0,0,.78)");
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 1, 1);
    }),
  };
}

const covers = new Map<string, CSSProperties>();

export function projectCover(primary: string, secondary: string): CSSProperties {
  const key = primary + secondary;
  const previous = covers.get(key);
  if (previous) return previous;
  const image = /^#[\da-f]{6}$/i.test(primary) && texture(64, ctx => {
    diagonal(ctx, primary, "#151519");
    glow(ctx, 0.52, 0.4, 0.52 * 0.62, 0.46 * 0.62, "#ffffff24");
    glow(ctx, 0.12, 0.86, 0.84 * 0.66, 0.78 * 0.66, primary + "f2");
    glow(ctx, 0.88, 0.14, 0.78 * 0.62, 0.74 * 0.62, secondary + "e6");
  });
  const style: CSSProperties = {
    backgroundColor: primary,
    backgroundImage: image || `linear-gradient(135deg, ${primary}, ${secondary})`,
    backgroundSize: "100% 100%",
  };
  // Projects can have custom badge colours. Don't retain an unbounded history.
  if (covers.size >= 64) covers.delete(covers.keys().next().value!);
  covers.set(key, style);
  return style;
}
