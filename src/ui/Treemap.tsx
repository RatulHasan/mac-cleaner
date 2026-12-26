import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { VNode } from "../lib/api";
import { share, sizeText } from "../lib/format";
import { hit, isOpen, layout, neighbour, type Direction, type Tile } from "../lib/layout";
import { paint, paintGlow, paintRings, type Pointer } from "../lib/paint";
import { covered, isInside } from "../lib/selection";
import type { Rect } from "../lib/squarify";
import type { Theme } from "../lib/tokens";

export interface TreemapHandle {
  /** Call just before the folder changes, so the change can animate from or to a tile. */
  willZoom(direction: "in" | "out", fromPath: string): void;
  focus(): void;
}

interface Props {
  root: VNode;
  rootPath: string;
  theme: Theme;
  selected: string[];
  onPick(tile: Tile, additive: boolean): void;
  onEnter(path: string): void;
  onLeave(): void;
  onHover(tile: Tile | null): void;
  onMenu(tile: Tile, x: number, y: number): void;
  onQuickLook(tile: Tile): void;
  onSize(area: number): void;
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function toRect(r: Rect, w: number, h: number): string {
  return `translate(${r.x}px, ${r.y}px) scale(${r.w / w}, ${r.h / h})`;
}

function fromRect(r: Rect, w: number, h: number): string {
  return `scale(${w / r.w}, ${h / r.h}) translate(${-r.x}px, ${-r.y}px)`;
}

/** The folder a double-click on a tile opens. */
function folderFor(tiles: Tile[], index: number): number {
  let i = index;
  while (i >= 0 && tiles[i].node.t !== "d") i = tiles[i].parent;
  return i;
}

export const Treemap = forwardRef<TreemapHandle, Props>(function Treemap(props, ref) {
  const { root, rootPath, theme, selected } = props;
  const stage = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const rings = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const hover = useRef(-1);
  const pointer = useRef<Pointer | null>(null);
  const frame = useRef(0);
  // How far each tile is into its hover, 0 to 1. Tiles ease in and out on their own.
  const lit = useRef(new Map<number, number>());
  const stamp = useRef(0);
  const pending = useRef<{ direction: "in" | "out"; path: string; rect: Rect | null } | null>(null);
  const shownPath = useRef(rootPath);
  const [spoken, setSpoken] = useState("");

  const tiles = useMemo(
    () => (box.w > 0 ? layout(root, rootPath, { x: 0, y: 0, w: box.w, h: box.h }) : []),
    [root, rootPath, box],
  );
  const live = useRef({ tiles, props });
  live.current = { tiles, props };

  useImperativeHandle(ref, () => ({
    willZoom(direction, fromPath) {
      if (reducedMotion() || !base.current || !ghost.current || box.w === 0) return;
      const g = ghost.current;
      g.width = base.current.width;
      g.height = base.current.height;
      g.getContext("2d")?.drawImage(base.current, 0, 0);
      const t = direction === "in" ? live.current.tiles.find((x) => x.path === fromPath && x.node.t !== "o") : null;
      pending.current = { direction, path: fromPath, rect: t ? { x: t.x, y: t.y, w: t.w, h: t.h } : null };
    },
    focus() {
      stage.current?.focus();
    },
  }));

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = { w: Math.floor(r.width), h: Math.floor(r.height) };
      setBox((b) => (b.w === next.w && b.h === next.h ? b : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (box.w > 0) props.onSize(box.w * box.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box]);

  const drawRings = () => {
    const c = rings.current;
    if (!c || box.w === 0) return;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);
    const sel = live.current.props.selected;
    paintRings(ctx, live.current.tiles, lit.current, (p) => covered(sel, p), theme);
    const g = glow.current?.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, box.w, box.h);
    paintGlow(g, live.current.tiles, lit.current, hover.current, reducedMotion() ? null : pointer.current, theme);
  };

  /** Move every lit tile one frame toward where it is going. True while any is still moving. */
  const step = (now: number): boolean => {
    const dt = stamp.current ? Math.min(64, now - stamp.current) : 16;
    stamp.current = now;
    const still = reducedMotion();
    let moving = false;
    for (const [i, p] of lit.current) {
      const goal = i === hover.current ? 1 : 0;
      const next = still ? goal : goal > p ? Math.min(1, p + dt / 220) : Math.max(0, p - dt / 320);
      if (next <= 0) lit.current.delete(i);
      else lit.current.set(i, next);
      if (next !== goal) moving = true;
    }
    return moving;
  };

  const run = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame((now) => {
      frame.current = 0;
      const moving = step(now);
      drawRings();
      if (moving) run();
      else stamp.current = 0;
    });
  };

  // Paint the tiles. Hover and selection live on their own canvas so this runs only when
  // the tiles change.
  useLayoutEffect(() => {
    const c = base.current;
    const r = rings.current;
    const gl = glow.current;
    if (!c || !r || !gl || box.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    for (const canvas of [c, r, gl]) {
      if (canvas.width !== box.w * dpr || canvas.height !== box.h * dpr) {
        canvas.width = box.w * dpr;
        canvas.height = box.h * dpr;
      }
    }
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);
    paint(ctx, tiles, { theme });
    hover.current = -1;
    lit.current.clear();
    drawRings();

    const zoom = pending.current;
    const changed = shownPath.current !== rootPath;
    shownPath.current = rootPath;
    if (!zoom || !changed || !ghost.current) return;
    pending.current = null;
    const g = ghost.current;
    let rect = zoom.rect;
    if (zoom.direction === "out") {
      // The folder just left is now a tile somewhere in this view.
      let found: Tile | undefined;
      for (const t of tiles) {
        if (t.node.t !== "o" && (t.path === zoom.path || isInside(zoom.path, t.path))) found = t;
      }
      rect = found ? { x: found.x, y: found.y, w: found.w, h: found.h } : null;
    }
    if (!rect || rect.w < 2 || rect.h < 2) return;
    const { w, h } = box;
    const [ghostEnd, baseStart] = zoom.direction === "in" ? [fromRect(rect, w, h), toRect(rect, w, h)] : [toRect(rect, w, h), fromRect(rect, w, h)];
    c.classList.remove("anim");
    g.classList.remove("anim");
    g.style.display = "block";
    g.style.transform = "none";
    g.style.opacity = "1";
    c.style.transform = baseStart;
    c.style.opacity = "0";
    r.style.opacity = "0";
    // Read layout once so the start state is committed before the transition begins.
    void c.offsetWidth;
    c.classList.add("anim");
    g.classList.add("anim");
    g.style.transform = ghostEnd;
    g.style.opacity = "0";
    c.style.transform = "none";
    c.style.opacity = "1";
    const done = window.setTimeout(() => {
      g.style.display = "none";
      c.classList.remove("anim");
      g.classList.remove("anim");
      r.style.opacity = "1";
    }, 320);
    return () => {
      window.clearTimeout(done);
      g.style.display = "none";
      c.classList.remove("anim");
      c.style.transform = "none";
      c.style.opacity = "1";
      r.style.opacity = "1";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles, theme]);

  useEffect(drawRings, [selected, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return hit(tiles, e.clientX - r.left, e.clientY - r.top);
  };

  // The light follows the pointer, so the rings are redrawn once a frame while it moves or
  // while a tile is easing in or out.
  const setHover = (i: number, at: Pointer | null) => {
    pointer.current = at;
    const changed = i !== hover.current;
    hover.current = i;
    if (i >= 0 && !lit.current.has(i)) lit.current.set(i, 0.001);
    run();
    if (changed) props.onHover(i >= 0 ? tiles[i] : null);
  };

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const describe = (t: Tile) => {
    const holder = t.parent >= 0 ? tiles[t.parent].node : root;
    return `${t.node.n}, ${sizeText(t.node.s)}, ${share(t.node.s, holder.s)} of ${holder.n || "this folder"}`;
  };

  const cursor = () => {
    const last = selected[selected.length - 1];
    return last ? tiles.findIndex((t) => t.path === last && t.node.t !== "o") : -1;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const dir = ARROWS[e.key];
    const current = cursor();
    if (dir) {
      e.preventDefault();
      let next = current < 0 ? 0 : neighbour(tiles, current, dir);
      // At the edge of a folder, step out to the tiles beside it.
      if (next < 0 && current >= 0 && tiles[current].parent >= 0) next = neighbour(tiles, tiles[current].parent, dir);
      if (next >= 0 && tiles[next]) {
        props.onPick(tiles[next], false);
        setSpoken(describe(tiles[next]));
      }
    } else if (e.key === "Enter" && current >= 0) {
      e.preventDefault();
      const folder = folderFor(tiles, current);
      if (folder >= 0 && tiles[folder].path !== rootPath) props.onEnter(tiles[folder].path);
    } else if (e.key === " " && current >= 0) {
      e.preventDefault();
      props.onQuickLook(tiles[current]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      props.onLeave();
    }
  };

  return (
    <div
      ref={stage}
      className="stage"
      tabIndex={0}
      role="application"
      aria-label={`Map of ${root.n}, ${sizeText(root.s)}. Arrow keys move between tiles, Enter opens a folder, Escape goes back.`}
      onKeyDown={onKey}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setHover(at(e), { x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onMouseLeave={() => setHover(-1, null)}
      onClick={(e) => {
        const i = at(e);
        if (i < 0) return;
        props.onPick(tiles[i], e.metaKey);
        setSpoken(describe(tiles[i]));
      }}
      onDoubleClick={(e) => {
        const folder = folderFor(tiles, at(e));
        if (folder >= 0) props.onEnter(tiles[folder].path);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const i = at(e);
        if (i >= 0) props.onMenu(tiles[i], e.clientX, e.clientY);
      }}
    >
      <canvas ref={base} />
      <canvas ref={ghost} className="ghost" style={{ display: "none" }} />
      <canvas ref={glow} className="glow" />
      <canvas ref={rings} className="rings" />
      <div className="sr-only" aria-live="polite">
        {spoken}
      </div>
      <ul className="sr-only">
        {tiles
          .filter((t, i) => t.depth === 0 && (isOpen(tiles, i) || true))
          .slice(0, 60)
          .map((t) => (
            <li key={t.path + t.node.t}>{describe(t)}</li>
          ))}
      </ul>
    </div>
  );
});
