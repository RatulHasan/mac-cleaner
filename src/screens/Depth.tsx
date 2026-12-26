import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { api, type Layer, type VNode } from "../lib/api";
import { baseName, share, tilde } from "../lib/format";
import { layout, type Tile } from "../lib/layout";
import { paint } from "../lib/paint";
import { useApp } from "../lib/store";
import { swatch, tileColor, UI, type Theme } from "../lib/tokens";
import { Amount, Empty, Icon, KindDot } from "../ui/bits";

const TEX_W = 760;
const TEX_H = 470;
const PLANE_W = 7.6;
const PLANE_H = 4.7;
const GAP = 3.1;
/** How thick a sheet is, and how far the largest tile on it can rise. */
const SLAB = 0.14;
const RISE = 0.62;
/** The gap a tile leaves on each side of its block, in texture points. */
const EDGE = 2.5;

function canWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Each layer is one folder drawn as its own map, filling the whole sheet. */
function drawLayer(layer: Layer, theme: Theme): { canvas: HTMLCanvasElement; focus: Tile | null; tiles: Tile[] } {
  const canvas = document.createElement("canvas");
  canvas.width = TEX_W * 2;
  canvas.height = TEX_H * 2;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2, 2);
  ctx.fillStyle = UI[theme].bg;
  ctx.fillRect(0, 0, TEX_W, TEX_H);
  // One level only: a sheet shows what is directly inside its folder.
  const flat = layer.tiles.map((t) => ({ ...t, c: undefined }));
  const root: VNode = { n: layer.name, s: layer.size, k: layer.kind, t: "d", c: flat, i: 0, mt: 0 };
  const tiles = layout(root, layer.path, { x: 3, y: 3, w: TEX_W - 6, h: TEX_H - 6 });
  // Each tile is the top of a block, so its colour runs to the block's corners.
  for (const t of tiles) {
    if (t.node.t === "x" || t.node.t === "c" || t.node.t === "v") continue;
    ctx.fillStyle = tileColor(t.node.k, 0, theme).top;
    ctx.fillRect(t.x + EDGE, t.y + EDGE, t.w - EDGE * 2, t.h - EDGE * 2);
  }
  paint(ctx, tiles, { theme });
  const focus = tiles.find((t) => t.node.n === layer.focus && t.node.t !== "o") ?? null;
  if (focus) {
    ctx.lineWidth = 5;
    ctx.strokeStyle = UI[theme].bg;
    ctx.strokeRect(focus.x + 2, focus.y + 2, focus.w - 4, focus.h - 4);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = UI[theme].accent;
    ctx.strokeRect(focus.x + 2, focus.y + 2, focus.w - 4, focus.h - 4);
  }
  return { canvas, focus, tiles };
}

function Stage({ layers, theme, active }: { layers: Layer[]; theme: Theme; active: number }) {
  const host = useRef<HTMLDivElement>(null);
  const api3 = useRef<{ setActive(i: number): void } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
    const stack = new THREE.Group();
    scene.add(stack);
    const ui = UI[theme];
    const dark = theme === "dark";
    const height = (layers.length - 1) * GAP;
    // Every material of one sheet, so the sheet can be dimmed as a whole.
    const sheets: THREE.Material[][] = [];
    const disposables: { dispose(): void }[] = [];
    const lineMaterial = new THREE.LineBasicMaterial({ color: ui.accent, transparent: true, opacity: 0.6 });
    const beamMaterial = new THREE.MeshBasicMaterial({ color: ui.accent, transparent: true, opacity: dark ? 0.06 : 0.05, side: THREE.DoubleSide, depthWrite: false });
    disposables.push(lineMaterial, beamMaterial);

    // Light from above and a little to the front, so the sides of each block read.
    scene.add(new THREE.AmbientLight(0xffffff, dark ? 1.5 : 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, dark ? 2.6 : 1.5);
    sun.position.set(5, 12, 7);
    scene.add(sun);
    scene.fog = new THREE.Fog(ui.bg, 10, 60);

    layers.forEach((layer, i) => {
      const { canvas, focus, tiles } = drawLayer(layer, theme);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const top = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
      const wall = new THREE.MeshLambertMaterial({ color: ui.raised, transparent: true });
      const mine: THREE.Material[] = [top, wall];
      const sides = new Map<string, THREE.MeshLambertMaterial>();
      const y = height / 2 - i * GAP;

      // The sheet itself: a slab with the folder's map on top.
      const slab = new THREE.BoxGeometry(PLANE_W, SLAB, PLANE_H);
      const sheet = new THREE.Mesh(slab, [wall, wall, top, wall, wall, wall]);
      sheet.position.y = y - SLAB / 2;
      stack.add(sheet);
      disposables.push(texture, top, wall, slab);

      // Each tile rises from the sheet as a block, taller the more of the folder it holds.
      let focusTop = y;
      let lifted = 0;
      for (const t of tiles) {
        const kind = t.node.t;
        if (kind === "x" || kind === "c" || kind === "v" || t.w < 12 || t.h < 12 || lifted >= 400) continue;
        lifted++;
        const [u0, u1] = [(t.x + EDGE) / TEX_W, (t.x + t.w - EDGE) / TEX_W];
        const [v0, v1] = [(t.y + EDGE) / TEX_H, (t.y + t.h - EDGE) / TEX_H];
        const rise = 0.05 + RISE * Math.sqrt(t.node.s / Math.max(1, layer.size));
        const block = new THREE.BoxGeometry((u1 - u0) * PLANE_W, rise, (v1 - v0) * PLANE_H);
        // The top face shows this tile's part of the map.
        const uv = block.getAttribute("uv");
        for (let n = 8; n < 12; n++) uv.setXY(n, u0 + uv.getX(n) * (u1 - u0), 1 - (v0 + (1 - uv.getY(n)) * (v1 - v0)));
        let side = sides.get(t.node.k);
        if (!side) {
          const c = tileColor(t.node.k, 0, theme);
          side = new THREE.MeshLambertMaterial({ color: dark ? c.top : c.bottom, transparent: true });
          sides.set(t.node.k, side);
          mine.push(side);
          disposables.push(side);
        }
        const mesh = new THREE.Mesh(block, [side, side, top, side, side, side]);
        mesh.position.set(((u0 + u1) / 2 - 0.5) * PLANE_W, y + rise / 2, ((v0 + v1) / 2 - 0.5) * PLANE_H);
        stack.add(mesh);
        disposables.push(block);
        if (t === focus) focusTop = y + rise;
      }
      sheets.push(mine);

      // The marked tile opens into the sheet below it: a shaft of light with fine edges.
      if (focus && i < layers.length - 1) {
        const x0 = ((focus.x + EDGE) / TEX_W - 0.5) * PLANE_W;
        const x1 = ((focus.x + focus.w - EDGE) / TEX_W - 0.5) * PLANE_W;
        const z0 = ((focus.y + EDGE) / TEX_H - 0.5) * PLANE_H;
        const z1 = ((focus.y + focus.h - EDGE) / TEX_H - 0.5) * PLANE_H;
        const below = y - GAP + RISE;
        const [hw, hh] = [PLANE_W / 2, PLANE_H / 2];
        const upper = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => new THREE.Vector3(x, focusTop, z));
        const lower = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, z]) => new THREE.Vector3(x, below, z));
        const g = new THREE.BufferGeometry().setFromPoints(upper.flatMap((a, n) => [a, lower[n]]));
        stack.add(new THREE.LineSegments(g, lineMaterial));
        const faces: THREE.Vector3[] = [];
        for (let n = 0; n < 4; n++) {
          const m = (n + 1) % 4;
          faces.push(upper[n], lower[n], lower[m], upper[n], lower[m], upper[m]);
        }
        const beam = new THREE.BufferGeometry().setFromPoints(faces);
        stack.add(new THREE.Mesh(beam, beamMaterial));
        disposables.push(g, beam);
      }
    });

    // A soft shadow on the floor under the stack, so it stands somewhere.
    const shade = document.createElement("canvas");
    shade.width = shade.height = 256;
    const sc = shade.getContext("2d")!;
    const fall = sc.createRadialGradient(128, 128, 0, 128, 128, 128);
    fall.addColorStop(0, `rgba(0,0,0,${dark ? 0.55 : 0.2})`);
    fall.addColorStop(0.55, `rgba(0,0,0,${dark ? 0.22 : 0.08})`);
    fall.addColorStop(1, "rgba(0,0,0,0)");
    sc.fillStyle = fall;
    sc.fillRect(0, 0, 256, 256);
    const shadeTexture = new THREE.CanvasTexture(shade);
    const shadeMaterial = new THREE.MeshBasicMaterial({ map: shadeTexture, transparent: true, depthWrite: false, fog: false });
    const shadeGeometry = new THREE.PlaneGeometry(PLANE_W * 2.1, PLANE_H * 2.4);
    const floor = new THREE.Mesh(shadeGeometry, shadeMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -height / 2 - 1.5;
    stack.add(floor);
    disposables.push(shadeTexture, shadeMaterial, shadeGeometry);

    let drag: { x: number; y: number } | null = null;
    const rest = { yaw: -0.55, distance: Math.max(14, 10.5 + height * 1.5) };
    let yaw = rest.yaw;
    let pitch = 0.42;
    let distance = rest.distance;
    // The view swings in when it opens, and keeps turning a moment after a drag is let go.
    const opened = performance.now();
    let arriving = true;
    let spin = { yaw: 0, pitch: 0 };
    let frame = 0;
    const render = (now: number) => {
      frame = 0;
      if (arriving) {
        const p = Math.min(1, (now - opened) / 900);
        const k = 1 - (1 - p) ** 3;
        yaw = rest.yaw - 0.9 * (1 - k);
        distance = rest.distance * (1 + 0.45 * (1 - k));
        arriving = p < 1;
      } else if (!drag && (Math.abs(spin.yaw) > 0.0004 || Math.abs(spin.pitch) > 0.0004)) {
        yaw += spin.yaw;
        pitch = Math.min(1.45, Math.max(0.08, pitch + spin.pitch));
        spin = { yaw: spin.yaw * 0.92, pitch: spin.pitch * 0.92 };
      } else if (!drag) {
        spin = { yaw: 0, pitch: 0 };
      }
      // A narrow stage sees less to each side, so stand further back.
      const d = distance * Math.max(1, 1.18 / camera.aspect);
      const r = Math.cos(pitch) * d;
      camera.position.set(Math.sin(yaw) * r, Math.sin(pitch) * d, Math.cos(yaw) * r);
      camera.lookAt(0, 0, 0);
      const fog = scene.fog as THREE.Fog;
      fog.near = d * 0.75;
      fog.far = d * 2.3;
      renderer.render(scene, camera);
      if (arriving || (!drag && (spin.yaw !== 0 || spin.pitch !== 0))) ask();
    };
    const ask = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      ask();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    const canvas = renderer.domElement;
    const down = (e: PointerEvent) => {
      arriving = false;
      spin = { yaw: 0, pitch: 0 };
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      spin = { yaw: -(e.clientX - drag.x) * 0.006, pitch: (e.clientY - drag.y) * 0.005 };
      yaw += spin.yaw;
      pitch = Math.min(1.45, Math.max(0.08, pitch + spin.pitch));
      drag = { x: e.clientX, y: e.clientY };
      ask();
    };
    const up = () => {
      drag = null;
      ask();
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      arriving = false;
      distance = Math.min(60, Math.max(6, distance * (1 + e.deltaY * 0.0015)));
      ask();
    };
    const key = (e: KeyboardEvent) => {
      const step = 0.12;
      if (e.key === "ArrowLeft") yaw -= step;
      else if (e.key === "ArrowRight") yaw += step;
      else if (e.key === "ArrowUp") pitch = Math.min(1.45, pitch + step);
      else if (e.key === "ArrowDown") pitch = Math.max(0.08, pitch - step);
      else return;
      arriving = false;
      e.preventDefault();
      ask();
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("keydown", key);

    api3.current = {
      setActive(i) {
        sheets.forEach((all, j) => all.forEach((m) => (m.opacity = i < 0 || i === j ? 1 : 0.22)));
        ask();
      },
    };

    return () => {
      api3.current = null;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener("keydown", key);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [layers, theme]);

  useEffect(() => api3.current?.setActive(active), [active, layers, theme]);

  return (
    <div
      className="depth-stage"
      ref={host}
      tabIndex={0}
      role="img"
      aria-label={`${layers.length} folders stacked from ${layers[0]?.name} down to ${layers[layers.length - 1]?.name}. The list beside it has the same folders.`}
    >
      <span className="depth-hint">Drag to turn · scroll to zoom</span>
    </div>
  );
}

export function Depth() {
  const path = useApp((s) => s.depth);
  const theme = useApp((s) => s.theme);
  const home = useApp((s) => s.boot?.home ?? "");
  const [layers, setLayers] = useState<Layer[] | null>(null);
  const [active, setActive] = useState(-1);
  const [flat] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches || !canWebGL());
  const close = () => useApp.getState().show(null);

  useEffect(() => {
    if (!path) return;
    let stale = false;
    void api.trace(path).then((l) => !stale && setLayers(l));
    return () => {
      stale = true;
    };
  }, [path]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const menu = (e: Event) => {
      if ((e as CustomEvent<string>).detail === "back") close();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("app-menu", menu);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("app-menu", menu);
    };
  }, []);

  if (!path) return null;
  const last = layers?.[layers.length - 1];
  const subject = last?.tiles.find((t) => t.n === last.focus);

  return (
    <section className="sheet" aria-label="Depth view" style={{ gridTemplateRows: "auto 1fr" }}>
      <div className="sheet-head" data-tauri-drag-region>
        <button className="ghost" onClick={close}>
          <Icon name="back" /> Back
        </button>
        <h1>
          {baseName(path)} {subject && <Amount bytes={subject.s} />}
        </h1>
        <span className="muted selectable" style={{ fontSize: 12 }}>
          {tilde(path, home)}
        </span>
        <button className="btn" onClick={() => void api.reveal(path)}>
          Reveal in Finder
        </button>
      </div>
      {!layers ? (
        <div />
      ) : layers.length === 0 ? (
        <Empty icon="layers" title="Not in this scan">
          <p>Scan the folder that holds this item to see its depth.</p>
        </Empty>
      ) : (
        <div className={`depth ${flat ? "flat" : ""}`}>
          {!flat && <Stage layers={layers} theme={theme} active={active} />}
          <div className="layers" onMouseLeave={() => setActive(-1)}>
            {layers.map((layer, i) => {
              const inside = layer.tiles.find((t) => t.n === layer.focus);
              return (
                <button
                  key={layer.path}
                  className={`layer ${active === i ? "on" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onClick={() => useApp.getState().openMap(layer.path, inside ? { path: `${layer.path === "/" ? "" : layer.path}/${layer.focus}`, size: inside.s } : undefined)}
                  title="Show on map"
                >
                  <span className="layer-top">
                    <KindDot kind={layer.kind} />
                    <b>{i === 0 && layer.path === "/" ? "This Mac" : layer.name}</b>
                    <Amount bytes={layer.size} />
                  </span>
                  {inside && (
                    <>
                      <span className="meter" style={{ height: 4 }}>
                        <span style={{ width: `${Math.max(1, (inside.s / Math.max(1, layer.size)) * 100)}%`, background: swatch(inside.k, theme) }} />
                      </span>
                      <small>
                        {layer.focus} is {share(inside.s, layer.size)} of this folder
                      </small>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
