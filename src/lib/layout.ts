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

/**
 * The top of an open folder, where its name and size sit. A large folder gets room for a
 * large figure; a small one gets a single line.
 */
export const HEADER_BIG = 82;
export const HEADER = 30;
const PAD = 5;

/** A tile large enough to carry its name, and so to be pointed at on its own. */
export function labelled(t: { w: number; h: number }): boolean {
  return t.w >= 46 && t.h >= 22;
}

/** Tiles that stand for something other than one file or folder have no path of their own. */
export function hasPath(node: VNode): boolean {
  return node.t !== "o";
}

/**
 * Lay out the children of `root` inside `rect`, parents before their children. With one
 * level every tile is a child of the folder shown; with two, each folder also shows what
 * is in it.
 */
export function layout(root: VNode, rootPath: string, rect: Rect, levels = 1): Tile[] {
  const out: Tile[] = [];
  place(root.c ?? [], rootPath, rect, 0, -1, out, levels);
  return out;
}

function place(nodes: VNode[], dir: string, rect: Rect, depth: number, parent: number, out: Tile[], levels: number) {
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
    // A folder shows what is in it, one level down. Deeper levels are a double-click away,
    // so every tile stays large enough to read.
    const open = depth < levels - 1 && !!kids && kids.length > 0 && r.w >= 96 && r.h >= 84;
    const header = !open ? 0 : r.w >= 210 && r.h >= 200 ? HEADER_BIG : HEADER;
    const index = out.length;
    out.push({ x: r.x, y: r.y, w: r.w, h: r.h, node, path, depth, parent, header: open ? header : 0 });
    if (open) {
      const inner = {
        x: r.x + PAD,
        y: r.y + PAD + header,
        w: r.w - PAD * 2,
        h: r.h - PAD * 2 - header,
      };
      place(kids, path, inner, depth + 1, index, out, levels);
    }
  }
}

/** A tile whose children are drawn inside it. */
export function isOpen(tiles: Tile[], index: number): boolean {
  return index + 1 < tiles.length && tiles[index + 1].parent === index;
}

/**
 * The tile under a point. A sliver too small to carry a name answers for its folder, so the
 * pointer never lands on something that cannot say what it is.
 */
export function hit(tiles: Tile[], x: number, y: number): number {
  for (let i = tiles.length - 1; i >= 0; i--) {
    const t = tiles[i];
    if (x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h) {
      return t.parent >= 0 && !labelled(t) ? t.parent : i;
    }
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
