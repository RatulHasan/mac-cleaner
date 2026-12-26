import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { api, type Layer, type VNode } from "../lib/api";
import { baseName, share, tilde } from "../lib/format";
import { layout, type Tile } from "../lib/layout";
import { paint } from "../lib/paint";
import { useApp } from "../lib/store";
import { swatch, UI, type Theme } from "../lib/tokens";
import { Amount, Empty, Icon, KindDot } from "../ui/bits";

const TEX_W = 760;
const TEX_H = 470;
const PLANE_W = 7.6;
const PLANE_H = 4.7;
const GAP = 3.1;

function canWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Each layer is one folder drawn as its own map, filling the whole sheet. */
function drawLayer(layer: Layer, theme: Theme): { canvas: HTMLCanvasElement; focus: Tile | null } {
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
  return { canvas, focus };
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
    const height = (layers.length - 1) * GAP;
    const sheets: THREE.MeshBasicMaterial[] = [];
    const disposables: { dispose(): void }[] = [];
    const lineMaterial = new THREE.LineBasicMaterial({ color: ui.accent, transparent: true, opacity: 0.55 });
    const edgeMaterial = new THREE.LineBasicMaterial({ color: ui.line });
    disposables.push(lineMaterial, edgeMaterial);

    layers.forEach((layer, i) => {
      const { canvas, focus } = drawLayer(layer, theme);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
      const geometry = new THREE.PlaneGeometry(PLANE_W, PLANE_H);
      const sheet = new THREE.Mesh(geometry, material);
      const y = height / 2 - i * GAP;
      sheet.rotation.x = -Math.PI / 2;
      sheet.position.y = y;
      stack.add(sheet);
      sheets.push(material);
      const edges = new THREE.EdgesGeometry(geometry);
      const frame = new THREE.LineSegments(edges, edgeMaterial);
      frame.rotation.x = -Math.PI / 2;
      frame.position.y = y;
      stack.add(frame);
      disposables.push(texture, material, geometry, edges);

      // The marked tile opens into the sheet below it.
      if (focus && i < layers.length - 1) {
        const x0 = (focus.x / TEX_W - 0.5) * PLANE_W;
        const x1 = ((focus.x + focus.w) / TEX_W - 0.5) * PLANE_W;
        const z0 = (focus.y / TEX_H - 0.5) * PLANE_H;
        const z1 = ((focus.y + focus.h) / TEX_H - 0.5) * PLANE_H;
        const below = y - GAP;
        const [hw, hh] = [PLANE_W / 2, PLANE_H / 2];
        const points = [
          [x0, y, z0, -hw, below, -hh],
          [x1, y, z0, hw, below, -hh],
          [x0, y, z1, -hw, below, hh],
          [x1, y, z1, hw, below, hh],
        ].flatMap(([a, b, c, d, e, f]) => [new THREE.Vector3(a, b, c), new THREE.Vector3(d, e, f)]);
        const g = new THREE.BufferGeometry().setFromPoints(points);
        stack.add(new THREE.LineSegments(g, lineMaterial));
        disposables.push(g);
      }
    });

    let yaw = -0.55;
    let pitch = 0.36;
    let distance = Math.max(14, 10.5 + height * 1.5);
    let frame = 0;
    const render = () => {
      frame = 0;
      // A narrow stage sees less to each side, so stand further back.
      const d = distance * Math.max(1, 1.18 / camera.aspect);
      const r = Math.cos(pitch) * d;
      camera.position.set(Math.sin(yaw) * r, Math.sin(pitch) * d, Math.cos(yaw) * r);
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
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
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      yaw -= (e.clientX - drag.x) * 0.006;
      pitch = Math.min(1.45, Math.max(0.08, pitch + (e.clientY - drag.y) * 0.005));
      drag = { x: e.clientX, y: e.clientY };
      ask();
    };
    const up = () => (drag = null);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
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
        sheets.forEach((m, j) => (m.opacity = i < 0 || i === j ? 1 : 0.28));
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
