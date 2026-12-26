import { size } from "./format";
import { isOpen, type Tile } from "./layout";
import { HOVER_LIFT, SPECIAL, tileColor, UI, type Theme } from "./tokens";

export const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';
/** Sizes are set in the rounded cut of the same family. */
export const NUM = `ui-rounded, "SF Pro Rounded", ${FONT}`;

const SPECIAL_LABEL: Record<string, string> = {
  x: "No access",
  c: "In iCloud",
  v: "Another disk",
};

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (max <= 8) return "";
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

/** Corner radius: generous on large tiles, tighter as they shrink or nest. */
export function radius(t: { w: number; h: number; depth: number }): number {
  const cap = t.depth === 0 ? 12 : t.depth === 1 ? 8 : 5;
  return Math.max(0, Math.min(cap, Math.min(t.w, t.h) * 0.16));
}

/** The gap a tile leaves on each side. */
function inset(t: Tile): number {
  return t.depth === 0 ? 1.5 : 1;
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (r >= 1.5) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

export function tileBox(ctx: CanvasRenderingContext2D, t: Tile, grow = 0) {
  const g = inset(t) - grow;
  box(ctx, t.x + g, t.y + g, t.w - g * 2, t.h - g * 2, radius(t) + grow);
}

export interface PaintOptions {
  theme: Theme;
}

/** A size as a large figure with a small unit after it. Returns the width drawn. */
function figure(ctx: CanvasRenderingContext2D, bytes: number, x: number, y: number, px: number, max: number): number {
  const s = size(bytes);
  const unitPx = Math.max(10, Math.round(px * 0.46));
  ctx.font = `${px >= 26 ? 500 : 600} ${px}px ${NUM}`;
  const nw = ctx.measureText(s.num).width;
  const gap = px * 0.16;
  ctx.font = `600 ${unitPx}px ${NUM}`;
  const uw = ctx.measureText(s.unit).width;
  if (nw + gap + uw > max) return 0;
  ctx.font = `${px >= 26 ? 500 : 600} ${px}px ${NUM}`;
  ctx.fillText(s.num, x, y);
  ctx.font = `600 ${unitPx}px ${NUM}`;
  ctx.fillText(s.unit, x + nw + gap, y);
  return nw + gap + uw;
}

/** A small folder outline before a folder's name. */
function folderGlyph(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  const k = s / 16;
  ctx.save();
  ctx.translate(x, y - s / 2);
  ctx.scale(k, k);
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(1.5, 4.6);
  ctx.quadraticCurveTo(1.5, 3, 3.1, 3);
  ctx.lineTo(6, 3);
  ctx.lineTo(7.6, 4.8);
  ctx.lineTo(12.9, 4.8);
  ctx.quadraticCurveTo(14.5, 4.8, 14.5, 6.4);
  ctx.lineTo(14.5, 11.4);
  ctx.quadraticCurveTo(14.5, 13, 12.9, 13);
  ctx.lineTo(3.1, 13);
  ctx.quadraticCurveTo(1.5, 13, 1.5, 11.4);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** Draw every tile. The context is already scaled for the display. */
export function paint(ctx: CanvasRenderingContext2D, tiles: Tile[], opts: PaintOptions) {
  const { theme } = opts;
  const special = SPECIAL[theme];
  const ui = UI[theme];
  const dark = theme === "dark";
  ctx.textAlign = "left";
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const g = inset(t);
    const x = t.x + g;
    const y = t.y + g;
    const w = t.w - g * 2;
    const h = t.h - g * 2;
    if (w <= 0 || h <= 0) continue;
    const kind = t.node.t;
    const isSpecial = kind === "x" || kind === "c" || kind === "v";
    const c = tileColor(t.node.k, t.depth, theme);
    const ink = isSpecial ? special.ink : c.ink;
    const open = isOpen(tiles, i);
    const r = radius(t);
    const big = w >= 56 && h >= 40;

    box(ctx, x, y, w, h, r);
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
    } else if (open) {
      ctx.fillStyle = c.tray;
      ctx.fill();
    } else if (w < 6 || h < 6) {
      ctx.fillStyle = c.bottom;
      ctx.fill();
    } else {
      // Lit from below: the name sits on the deep end, the light pools at the foot.
      const fill = ctx.createLinearGradient(0, y, 0, y + h);
      fill.addColorStop(0, c.top);
      fill.addColorStop(1, c.bottom);
      ctx.fillStyle = fill;
      ctx.fill();
      if (big) {
        const cx = x + w * 0.72;
        const cy = y + h * 1.08;
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w * 0.8, h * 0.95));
        glow.addColorStop(0, c.light);
        glow.addColorStop(1, c.light + "00");
        ctx.fillStyle = glow;
        ctx.fill();
      }
    }

    // A hairline that catches the light along the top edge.
    if (!isSpecial && w >= 14 && h >= 14) {
      ctx.save();
      box(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(0, r - 0.5));
      if (open) {
        ctx.strokeStyle = c.edge;
        ctx.globalAlpha = dark ? 0.22 : 0.3;
      } else {
        const rim = ctx.createLinearGradient(0, y, 0, y + h);
        rim.addColorStop(0, c.edge);
        rim.addColorStop(0.55, c.edge + "30");
        rim.addColorStop(1, c.edge + "70");
        ctx.strokeStyle = rim;
        ctx.globalAlpha = dark ? 0.75 : 0.55;
      }
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = ink;
    ctx.textBaseline = "middle";
    if (open) {
      if (t.header > 0) {
        const tall = t.header >= 26;
        const padX = tall ? 11 : 8;
        const cy = y + t.header / 2 + (tall ? 2 : 1.5);
        const dot = t.node.m === 1 ? 14 : 0;
        const room = w - padX * 2;
        // In a tight header the name wins and the size is left out.
        ctx.font = `600 ${tall ? 12.5 : 11}px ${NUM}`;
        const s = size(t.node.s);
        const sizeW = ctx.measureText(`${s.num} ${s.unit}`).width;
        const both = room > sizeW + 48 + dot;
        if (both) {
          ctx.textAlign = "right";
          ctx.fillText(`${s.num} ${s.unit}`, x + w - padX, cy);
          ctx.textAlign = "left";
        }
        ctx.font = `600 ${tall ? 13 : 11.5}px ${FONT}`;
        const name = fit(ctx, t.node.n, (both ? room - sizeW - 12 : room) - dot);
        ctx.fillText(name, x + padX, cy);
        if (name) mark(ctx, t, x + padX + ctx.measureText(name).width + 8, cy, ui);
      }
      continue;
    }
    if (w < 46 || h < 22) continue;

    const label = isSpecial ? SPECIAL_LABEL[kind] : null;
    const dot = t.node.m === 1 ? 13 : 0;
    if (w >= 132 && h >= 96) {
      // Room for the name and a large figure.
      const pad = Math.min(18, 10 + w * 0.02);
      const namePx = w >= 260 && h >= 170 ? 15 : 13;
      const glyph = kind === "d" && !isSpecial ? namePx + 3 : 0;
      const ny = y + pad + namePx * 0.62;
      if (glyph) folderGlyph(ctx, x + pad, ny, glyph, ink);
      const nx = x + pad + (glyph ? glyph + 6 : 0);
      ctx.font = `600 ${namePx}px ${FONT}`;
      const name = fit(ctx, t.node.n, w - (nx - x) - pad - dot);
      ctx.fillText(name, nx, ny);
      if (name) mark(ctx, t, nx + ctx.measureText(name).width + 8, ny, ui);
      const px = Math.round(Math.max(20, Math.min(60, w * 0.17, h * 0.26)));
      ctx.textBaseline = "alphabetic";
      const fy = ny + namePx * 0.62 + px * 0.98;
      if (t.node.s > 0) {
        if (!figure(ctx, t.node.s, x + pad, fy, px, w - pad * 2)) figure(ctx, t.node.s, x + pad, fy - 4, 16, w - pad * 2);
      }
      if (label) {
        ctx.textBaseline = "middle";
        ctx.font = `500 12px ${FONT}`;
        ctx.fillText(fit(ctx, label, w - pad * 2), x + pad, fy + (t.node.s > 0 ? 16 : -px * 0.5));
      }
      continue;
    }
    const two = h >= 40;
    ctx.font = `600 12px ${FONT}`;
    const name = fit(ctx, t.node.n, w - 16 - dot);
    const ny = two ? y + 15 : y + h / 2 + 0.5;
    ctx.fillText(name, x + 8, ny);
    if (name) mark(ctx, t, x + 8 + ctx.measureText(name).width + 8, ny, ui);
    if (two) {
      if (label) {
        ctx.font = `500 11px ${FONT}`;
        ctx.fillText(fit(ctx, label, w - 16), x + 8, y + 31);
      } else if (t.node.s > 0) {
        ctx.textBaseline = "alphabetic";
        figure(ctx, t.node.s, x + 8, y + 36, 13, w - 16);
      }
    }
  }
}

/** A small dot beside the name: a rule on the Clean screen can clear this. */
function mark(ctx: CanvasRenderingContext2D, t: Tile, cx: number, cy: number, ui: { text: string; bg: string }) {
  if (t.node.m !== 1 || cx + 6 > t.x + t.w - 4) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, 5, 0, Math.PI * 2);
  ctx.fillStyle = ui.bg;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 2.75, 0, Math.PI * 2);
  ctx.fillStyle = ui.text;
  ctx.fill();
  ctx.restore();
}

export interface Pointer {
  x: number;
  y: number;
}

/** The light under the pointer, and rings for the selected tiles. */
export function paintRings(
  ctx: CanvasRenderingContext2D,
  tiles: Tile[],
  hover: number,
  selected: (path: string) => boolean,
  pointer: Pointer | null,
  theme: Theme,
) {
  const ui = UI[theme];
  const lit = tiles[hover];
  if (hover >= 0 && lit) {
    ctx.save();
    tileBox(ctx, lit);
    ctx.clip();
    if (pointer) {
      const reach = Math.max(90, Math.min(260, Math.max(lit.w, lit.h) * 0.7));
      const light = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, reach);
      const a = Math.round(HOVER_LIFT * 255).toString(16).padStart(2, "0");
      light.addColorStop(0, "#ffffff" + a);
      light.addColorStop(1, "#ffffff00");
      ctx.fillStyle = light;
      ctx.fillRect(lit.x, lit.y, lit.w, lit.h);
    }
    ctx.restore();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme === "dark" ? "#ffffffd9" : "#15161ad9";
    tileBox(ctx, lit, -0.75);
    ctx.stroke();
  }
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.node.t === "o" || !selected(t.path)) continue;
    // Only the outermost selected tile gets the ring.
    if (t.parent >= 0 && selected(tiles[t.parent].path)) continue;
    ctx.lineWidth = 5;
    ctx.strokeStyle = ui.bg;
    tileBox(ctx, t, -1.5);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = ui.accent;
    tileBox(ctx, t, -1.5);
    ctx.stroke();
  }
}
