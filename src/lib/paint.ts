import { sizeText } from "./format";
import { isOpen, type Tile } from "./layout";
import { SPECIAL, tileColor, UI, type Theme } from "./tokens";

export const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';

const SPECIAL_LABEL: Record<string, string> = {
  x: "No access",
  c: "In iCloud",
  v: "Another disk",
};

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (max <= 8) return "";
  // Most names fit: only measure the ones that may not.
  if (text.length * 5.2 < max) return text;
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo < 2 ? "" : text.slice(0, lo) + "…";
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  if (w > 10 && h > 10) ctx.roundRect(x, y, w, h, 3);
  else ctx.rect(x, y, w, h);
}

export interface PaintOptions {
  theme: Theme;
  /** Draw only this tile index with a ring, used by the depth view. */
  focus?: number;
}

/** Draw every tile. The context is already scaled for the display. */
export function paint(ctx: CanvasRenderingContext2D, tiles: Tile[], opts: PaintOptions) {
  const { theme } = opts;
  const special = SPECIAL[theme];
  const ui = UI[theme];
  ctx.textBaseline = "middle";
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const x = t.x + 0.5;
    const y = t.y + 0.5;
    const w = t.w - 1;
    const h = t.h - 1;
    if (w <= 0 || h <= 0) continue;
    const kind = t.node.t;
    const isSpecial = kind === "x" || kind === "c" || kind === "v";
    const c = tileColor(t.node.k, t.depth, theme);
    const ink = isSpecial ? special.ink : c.ink;

    box(ctx, x, y, w, h);
    if (isSpecial) {
      ctx.fillStyle = special.fill;
      ctx.fill();
      if (w > 6 && h > 6) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = special.stripe;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let s = -h; s < w; s += 9) {
          ctx.moveTo(x + s, y + h);
          ctx.lineTo(x + s + h, y);
        }
        ctx.stroke();
        ctx.restore();
      }
    } else if (w < 5 || h < 5) {
      ctx.fillStyle = c.to;
      ctx.fill();
    } else {
      const g = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
      g.addColorStop(0, c.from);
      g.addColorStop(1, c.to);
      ctx.fillStyle = g;
      ctx.fill();
    }

    const open = isOpen(tiles, i);
    ctx.fillStyle = ink;
    if (open) {
      if (t.header > 0) {
        const size = sizeText(t.node.s);
        ctx.font = `500 11px ${FONT}`;
        const sw = ctx.measureText(size).width;
        const room = w - 14;
        const dot = t.node.m === 1 ? 14 : 0;
        // In a tight header the name wins and the size is left out.
        const both = room > sw + 44 + dot;
        const cy = y + 1 + t.header / 2;
        if (both) {
          ctx.textAlign = "right";
          ctx.fillText(size, x + w - 7, cy);
        }
        ctx.textAlign = "left";
        ctx.font = `600 11.5px ${FONT}`;
        // The name gives up room for the size, and for the mark when there is one.
        const name = fit(ctx, t.node.n, (both ? room - sw - 10 : room) - dot);
        ctx.fillText(name, x + 7, cy);
        if (name) mark(ctx, t, x + 7 + ctx.measureText(name).width + 8, cy, ui);
      }
      continue;
    }
    if (w >= 44 && h >= 22) {
      const label = isSpecial ? SPECIAL_LABEL[kind] : null;
      const two = h >= 38;
      ctx.textAlign = "left";
      ctx.font = `600 12px ${FONT}`;
      const name = fit(ctx, t.node.n, w - 14 - (t.node.m === 1 ? 12 : 0));
      const ny = two ? y + 14 : y + h / 2;
      ctx.fillText(name, x + 7, ny);
      if (name) mark(ctx, t, x + 7 + ctx.measureText(name).width + 8, ny, ui);
      if (two) {
        ctx.font = `500 11px ${FONT}`;
        const second = label ? `${label} · ${sizeText(t.node.s)}` : sizeText(t.node.s);
        ctx.fillText(fit(ctx, t.node.s > 0 ? second : (label ?? ""), w - 14), x + 7, y + 29);
      }
    }
  }
}

/** A small dot beside the name: a rule on the Clean screen can clear this. */
function mark(
  ctx: CanvasRenderingContext2D,
  t: Tile,
  cx: number,
  cy: number,
  ui: { accent: string; bg: string },
) {
  if (t.node.m !== 1 || cx + 5 > t.x + t.w - 3) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = ui.bg;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fillStyle = ui.accent;
  ctx.fill();
  ctx.restore();
}

/** Rings for the tile under the pointer and the selected tiles. */
export function paintRings(
  ctx: CanvasRenderingContext2D,
  tiles: Tile[],
  hover: number,
  selected: (path: string) => boolean,
  cursor: number,
  theme: Theme,
) {
  const ui = UI[theme];
  const ring = (t: Tile, color: string, width: number, inset: number) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    box(ctx, t.x + inset, t.y + inset, t.w - inset * 2, t.h - inset * 2);
    ctx.stroke();
  };
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.node.t === "o" || !selected(t.path)) continue;
    // Only the outermost selected tile gets the ring.
    if (t.parent >= 0 && selected(tiles[t.parent].path)) continue;
    ring(t, ui.bg, 4, 2);
    ring(t, ui.accent, 2, 2);
  }
  if (hover >= 0 && tiles[hover]) ring(tiles[hover], theme === "dark" ? "#ffffff" : "#14161a", 1.5, 1.25);
  if (cursor >= 0 && tiles[cursor] && !selected(tiles[cursor].path)) {
    ring(tiles[cursor], ui.accent, 2, 2);
  }
}
