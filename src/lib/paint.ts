import { size } from "./format";
import { HEADER_BIG, isOpen, type Tile } from "./layout";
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
  const cap = t.depth === 0 ? 14 : 8;
  return Math.max(0, Math.min(cap, Math.min(t.w, t.h) * 0.16));
}

/** The gap a tile leaves on each side. */
export function inset(t: Tile): number {
  return t.depth === 0 ? 2.5 : 1.5;
}

/** How much of a folder's colour shows through the tiles inside it. */
export const PANE = 0.62;

/** The colour a tile inside a folder is washed with: deep on dark, pale on light. */
export function paneColor(c: { top: string; light: string }, theme: Theme): string {
  return theme === "dark" ? c.top : c.light;
}

function alpha(a: number): string {
  return Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, "0");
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

export interface Pointer {
  x: number;
  y: number;
}

export interface PaintOptions {
  theme: Theme;
  /** True when the bodies of the top tiles are drawn elsewhere (`liquid.ts`): text only here. */
  glass?: boolean;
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

/** A tile in motion: how far it is into its hover, the clock, and where the pointer is. */
export interface Live {
  /** 0 at rest, 1 fully under the pointer. */
  energy: number;
  /** Seconds, for the swell. */
  time: number;
  pointer: Pointer | null;
}

/** A steady number from a name, so each tile's water sits a little differently. */
export function seedOf(text: string): number {
  let n = 7;
  for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) % 6283;
  return n / 1000;
}

/** How far down from its top a tile's name and size reach, with a little air under them. */
function textFoot(w: number, h: number): number {
  if (w >= 132 && h >= 96) {
    const pad = Math.min(18, 10 + w * 0.02);
    const namePx = w >= 260 && h >= 170 ? 15 : 13;
    const px = Math.round(Math.max(20, Math.min(60, w * 0.17, h * 0.26)));
    return pad + namePx * 1.24 + px + 12;
  }
  return h >= 40 ? 46 : h;
}

/**
 * Where the water sits in a tile `w` by `h`, or null when the tile is too small to hold
 * any. `level` is the resting line, measured from the tile's top; `reach` is the most the
 * surface can ever rise above it, swell, wake and far edge included. The line is placed so
 * that the reach ends under the text.
 */
export function waterShape(w: number, h: number) {
  if (w < 46 || h < 64) return null;
  const calm = Math.min(h * 0.06, 14);
  const swell = Math.min(h * 0.045, 11);
  const lift = h * 0.03;
  // Seen from a little above, the surface has a far edge: the lip.
  const lip = Math.max(2, Math.min(9, w * 0.018 + 2.5));
  // The pointer presses the surface down where it is; the water it moves rises either side.
  const press = Math.min(18, h * 0.08);
  const pressWide = Math.max(14, Math.min(54, w * 0.12));
  const reach = calm * 1.9 + swell * 1.7 + lift + lip + press * 0.45;
  const level = Math.max(textFoot(w, h) + reach, h * 0.58);
  if (level + calm + 6 > h) return null;
  return { level, reach, calm, swell, lift, lip, press, pressWide };
}

/**
 * The water in a tile: a calm surface at rest, a swell that travels while the pointer is on
 * it. The surface is placed under the name and size and cannot climb into them, however
 * high the swell, so the text always sits on the plain colour the contrast test measures.
 */
function water(
  ctx: CanvasRenderingContext2D,
  t: Tile,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: { light: string; bottom: string },
  dark: boolean,
  live: Live | null,
) {
  const shape = waterShape(w, h);
  if (!shape) return;
  const e = live?.energy ?? 0;
  const time = live?.time ?? 0;
  const { calm, swell, lift, lip, pressWide } = shape;
  const press = live?.pointer ? shape.press : 0;
  const pressAt = live?.pointer?.x ?? 0;
  const level = y + shape.level;
  const seed = seedOf(t.node.n);
  const span = Math.max(140, w * 1.25);
  const k = (Math.PI * 2) / span;
  const surface = (px: number, raise: number, lead: number) => {
    const u = (px - x) * k;
    const d = (px - pressAt) / pressWide;
    return (
      level -
      raise -
      e * lift +
      e * press * (1 - d * d) * Math.exp(-0.5 * d * d) +
      calm * Math.sin(u + seed + lead) +
      e * swell * (Math.sin(u / 0.62 - time * 2.4 + seed * 1.7 + lead) + 0.5 * Math.sin(u / 0.37 + time * 1.5 + lead))
    );
  };
  const trace = (raise: number, lead: number, close: boolean) => {
    ctx.beginPath();
    ctx.moveTo(x, surface(x, raise, lead));
    for (let px = x + 6; px < x + w; px += 6) ctx.lineTo(px, surface(px, raise, lead));
    ctx.lineTo(x + w, surface(x + w, raise, lead));
    if (close) {
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
    }
  };
  ctx.save();
  box(ctx, x, y, w, h, r);
  ctx.clip();
  // The far swell, a veil behind the surface.
  trace(calm * 0.9, 2.1, true);
  ctx.fillStyle = dark ? "#ffffff12" : "#ffffff55";
  ctx.fill();
  // The water itself: brightest at the surface, clearing toward the foot.
  const body = ctx.createLinearGradient(0, level - calm, 0, y + h);
  const tint = dark ? c.light : c.bottom;
  body.addColorStop(0, tint + alpha(0.5 + 0.3 * e));
  body.addColorStop(0.55, tint + alpha(0.14 + 0.1 * e));
  body.addColorStop(1, tint + "00");
  trace(0, 0, true);
  ctx.fillStyle = body;
  ctx.fill();
  // The surface between its far edge and its near one, catching the light.
  ctx.beginPath();
  ctx.moveTo(x, surface(x, lip, 0.5));
  for (let px = x + 6; px < x + w; px += 6) ctx.lineTo(px, surface(px, lip, 0.5));
  ctx.lineTo(x + w, surface(x + w, lip, 0.5));
  for (let px = x + w; px > x; px -= 6) ctx.lineTo(px, surface(px, 0, 0));
  ctx.lineTo(x, surface(x, 0, 0));
  ctx.closePath();
  const sheen = ctx.createLinearGradient(x, 0, x + w, 0);
  const strong = dark ? 0.34 + 0.2 * e : 0.75;
  sheen.addColorStop(0, "#ffffff" + alpha(strong));
  sheen.addColorStop(0.45, "#ffffff" + alpha(strong * 0.35));
  sheen.addColorStop(1, "#ffffff" + alpha(strong * 0.8));
  ctx.fillStyle = sheen;
  ctx.fill();
  // The near edge: a soft band of light, then a fine bright line.
  ctx.lineJoin = "round";
  trace(0, 0, false);
  ctx.strokeStyle = "#ffffff" + alpha(dark ? 0.14 + 0.1 * e : 0.5);
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.strokeStyle = "#ffffff" + alpha(dark ? 0.7 + 0.3 * e : 0.95);
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.restore();
}

/** Draw one tile. `live` is given while the pointer is on it. */
export function paintTile(ctx: CanvasRenderingContext2D, tiles: Tile[], i: number, theme: Theme, live: Live | null = null, glass = false) {
  const special = SPECIAL[theme];
  const ui = UI[theme];
  const dark = theme === "dark";
  const t = tiles[i];
  ctx.textAlign = "left";
  const g = inset(t);
  const x = t.x + g;
  const y = t.y + g;
  const w = t.w - g * 2;
  const h = t.h - g * 2;
  if (w <= 0 || h <= 0) return;
  const kind = t.node.t;
  const isSpecial = kind === "x" || kind === "c" || kind === "v";
  const c = tileColor(t.node.k, t.depth, theme);
  const ink = isSpecial ? special.ink : c.ink;
  const open = isOpen(tiles, i);
  const r = radius(t);
  const big = w >= 56 && h >= 40;

  // With glass on, this tile's body, light and rim are already on the layer below.
  const bare = glass && t.depth === 0 && !isSpecial;
  box(ctx, x, y, w, h, r);
  if (bare) {
    // Text only.
  } else if (isSpecial) {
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
  } else if (t.depth > 0) {
    // Inside a folder: a pane the folder's colour shows through.
    // The wash thins toward the foot, where the folder's light comes through.
    const wash = ctx.createLinearGradient(0, y, 0, y + h);
    const tint = paneColor(c, theme);
    wash.addColorStop(0, tint + alpha(PANE));
    wash.addColorStop(0.45, tint + alpha(PANE));
    wash.addColorStop(1, tint + alpha(PANE * 0.3));
    ctx.fillStyle = wash;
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
      const cx = x + w * 0.6;
      const cy = y + h * 1.04;
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w * 0.85, h));
      glow.addColorStop(0, c.light);
      glow.addColorStop(1, c.light + "00");
      ctx.fillStyle = glow;
      ctx.fill();
    }
    if (t.depth === 0) water(ctx, t, x, y, w, h, r, c, dark, live);
  }
  if (!bare && live && live.energy > 0 && live.pointer && !isSpecial && !open && Math.min(w, h) >= 30) {
    // A soft light under the pointer. It is drawn before the text and stays within the
    // lift the contrast test allows for.
    ctx.save();
    box(ctx, x, y, w, h, r);
    ctx.clip();
    const reach = Math.max(70, Math.min(280, Math.max(w, h) * 0.6));
    const light = ctx.createRadialGradient(live.pointer.x, live.pointer.y, 0, live.pointer.x, live.pointer.y, reach);
    light.addColorStop(0, "#ffffff" + alpha(HOVER_LIFT * live.energy));
    light.addColorStop(1, "#ffffff00");
    ctx.fillStyle = light;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  // A hairline that catches the light along the top edge.
  if (!bare && !isSpecial && w >= 14 && h >= 14) {
    ctx.save();
    box(ctx, x + 0.5, y + 0.5, w - 1, h - 1, Math.max(0, r - 0.5));
    if (t.depth > 0) {
      ctx.strokeStyle = c.edge;
      ctx.globalAlpha = dark ? 0.3 : 0.4;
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
    if (t.header >= HEADER_BIG) {
      // Name over a large figure.
      const pad = 16;
      const ny = y + 22;
      folderGlyph(ctx, x + pad, ny, 18, ink);
      ctx.font = `600 15px ${FONT}`;
      const nx = x + pad + 25;
      const name = fit(ctx, t.node.n, w - (nx - x) - pad - (t.node.m === 1 ? 14 : 0));
      ctx.fillText(name, nx, ny);
      if (name) mark(ctx, t, nx + ctx.measureText(name).width + 9, ny, ui);
      ctx.textBaseline = "alphabetic";
      const px = Math.round(Math.max(30, Math.min(40, w * 0.11)));
      figure(ctx, t.node.s, x + pad, y + 36 + px * 0.9, px, w - pad * 2);
    } else if (t.header > 0) {
      const padX = 12;
      const cy = y + t.header / 2 + 2.5;
      const dot = t.node.m === 1 ? 14 : 0;
      const room = w - padX * 2;
      // In a tight header the name wins and the size is left out.
      ctx.font = `600 12.5px ${NUM}`;
      const s = size(t.node.s);
      const sizeW = ctx.measureText(`${s.num} ${s.unit}`).width;
      const both = room > sizeW + 48 + dot;
      if (both) {
        ctx.textAlign = "right";
        ctx.fillText(`${s.num} ${s.unit}`, x + w - padX, cy);
        ctx.textAlign = "left";
      }
      ctx.font = `600 13px ${FONT}`;
      const name = fit(ctx, t.node.n, (both ? room - sizeW - 12 : room) - dot);
      ctx.fillText(name, x + padX, cy);
      if (name) mark(ctx, t, x + padX + ctx.measureText(name).width + 8, cy, ui);
    }
    return;
  }
  if (w < 46 || h < 22) return;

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
    const px = Math.round(Math.max(20, Math.min(t.depth > 0 ? 40 : 60, w * 0.17, h * 0.26)));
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
    return;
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

/** Draw every tile. The context is already scaled for the display. */
export function paint(ctx: CanvasRenderingContext2D, tiles: Tile[], opts: PaintOptions) {
  for (let i = 0; i < tiles.length; i++) paintTile(ctx, tiles, i, opts.theme, null, opts.glass);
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

export function ease(p: number): number {
  return 1 - (1 - p) * (1 - p) * (1 - p);
}

/**
 * What the pointer does, and rings for the selected tiles. `lit` says how far each tile is
 * into its hover, 0 to 1. A lit tile is drawn again with its water moving, then given a
 * bright rim.
 */
export function paintRings(
  ctx: CanvasRenderingContext2D,
  tiles: Tile[],
  lit: Map<number, number>,
  hover: number,
  selected: (path: string) => boolean,
  pointer: Pointer | null,
  time: number,
  theme: Theme,
  glass = false,
) {
  const ui = UI[theme];
  for (const [i, raw] of lit) {
    const t = tiles[i];
    if (!t || raw <= 0) continue;
    const energy = ease(raw);
    // A folder showing its contents keeps them as drawn; it gets the rim only.
    if (!glass && !isOpen(tiles, i)) paintTile(ctx, tiles, i, theme, { energy, time, pointer: i === hover ? pointer : null });
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = (theme === "dark" ? "#ffffff" : "#15161a") + alpha(0.9 * energy);
    tileBox(ctx, t, -0.75);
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
