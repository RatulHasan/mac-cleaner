import type { VNode } from "./api";
import { join } from "./format";
import { squarify, type Rect } from "./squarify";

export interface Tile extends Rect {
  node: VNode;
  path: string;
  depth: number;
  /** Index of the tile that holds this one, or -1 at the top. */
  parent: number;
  /** Height of the name strip when the tile shows its children, else 0. */
  header: number;
}

/** The name strip of an open folder: taller at the top level, where the names are larger. */
export const HEADER = 28;
const HEADER_INNER = 21;
const PAD = 3;

/** Tiles that stand for something other than one file or folder have no path of their own. */
export function hasPath(node: VNode): boolean {
  return node.t !== "o";
}

/** Lay out the children of `root` inside `rect`, parents before their children. */
export function layout(root: VNode, rootPath: string, rect: Rect): Tile[] {
  const out: Tile[] = [];
  place(root.c ?? [], rootPath, rect, 0, -1, out);
  return out;
}

function place(nodes: VNode[], dir: string, rect: Rect, depth: number, parent: number, out: Tile[]) {
  if (nodes.length === 0 || rect.w < 2 || rect.h < 2) return;
  const rects = squarify(
    nodes.map((n) => n.s),
    rect,
  );
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const r = rects[i];
    if (r.w < 1 || r.h < 1) continue;
    const path = hasPath(node) ? join(dir, node.n) : dir;
    const kids = node.c;
    const open = !!kids && kids.length > 0 && r.w >= 48 && r.h >= 40;
    const header = open && r.w >= 64 && r.h >= 58 ? (depth === 0 && r.w >= 120 && r.h >= 90 ? HEADER : HEADER_INNER) : 0;
    const index = out.length;
    out.push({ x: r.x, y: r.y, w: r.w, h: r.h, node, path, depth, parent, header: open ? header : 0 });
    if (open) {
      const inner = {
        x: r.x + PAD,
        y: r.y + PAD + header,
        w: r.w - PAD * 2,
        h: r.h - PAD * 2 - header,
      };
      place(kids, path, inner, depth + 1, index, out);
    }
  }
}

/** A tile whose children are drawn inside it. */
export function isOpen(tiles: Tile[], index: number): boolean {
  return index + 1 < tiles.length && tiles[index + 1].parent === index;
}

/** The deepest tile under a point. */
export function hit(tiles: Tile[], x: number, y: number): number {
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h) return i;
  }
  return -1;
}

export type Direction = "left" | "right" | "up" | "down";

/** The nearest tile at the same depth in a direction, for the arrow keys. */
export function neighbour(tiles: Tile[], from: number, dir: Direction): number {
  const a = tiles[from];
  if (!a) return -1;
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < tiles.length; i++) {
    const b = tiles[i];
    if (i === from || b.depth !== a.depth) continue;
    const dx = b.x + b.w / 2 - ax;
    const dy = b.y + b.h / 2 - ay;
    const along = dir === "left" ? -dx : dir === "right" ? dx : dir === "up" ? -dy : dy;
    if (along <= 0.5) continue;
    const across = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    // Prefer tiles that overlap on the other axis.
    const overlaps =
      dir === "left" || dir === "right"
        ? b.y < a.y + a.h && b.y + b.h > a.y
        : b.x < a.x + a.w && b.x + b.w > a.x;
    const score = along + across * 2 + (overlaps ? 0 : 10_000);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}
