import { useEffect, useRef, useState } from "react";
import { api, KIND_NAME, KINDS, type SearchResult, type View } from "../lib/api";
import { baseName, count, parent, sizeText, tilde } from "../lib/format";
import { hasPath, type Tile } from "../lib/layout";
import { covered, isInside } from "../lib/selection";
import { queryActive, useApp } from "../lib/store";
import { Amount, Empty, Icon, KindDot, Switch } from "../ui/bits";
import { Treemap, type TreemapHandle } from "../ui/Treemap";
import { AccessNotice } from "./Clean";

const SIZES: [string, number][] = [
  ["Any size", 0],
  ["10 MB", 10e6],
  ["100 MB", 100e6],
  ["500 MB", 500e6],
  ["1 GB", 1e9],
  ["5 GB", 5e9],
];
const AGES: [string, number][] = [
  ["Any age", 0],
  ["1 month", 30],
  ["6 months", 182],
  ["1 year", 365],
  ["2 years", 730],
];

interface MenuState {
  x: number;
  y: number;
  path: string;
  name: string;
  folder: boolean;
  blocked: string | null | undefined;
}

function Crumbs({ view, onGo }: { view: View; onGo: (path: string) => void }) {
  const home = useApp((s) => s.boot?.home ?? "");
  const root = view.scan_root;
  const rootName = root === "/" ? "This Mac" : root === home ? "Home" : baseName(root);
  const rest = view.path === root ? [] : view.path.slice(root === "/" ? 1 : root.length + 1).split("/");
  let at = root;
  return (
    <nav className="crumbs" aria-label="Folder" style={{ flex: "0 1 auto" }}>
      <button onClick={() => onGo(root)}>{rootName}</button>
      {rest.map((name) => {
        at = at === "/" ? `/${name}` : `${at}/${name}`;
        const target = at;
        return (
          <span key={target} style={{ display: "contents" }}>
            <Icon name="chevron" size={10} />
            <button onClick={() => onGo(target)}>{name}</button>
          </span>
        );
      })}
    </nav>
  );
}

function FindBar({ result }: { result: SearchResult | null }) {
  const query = useApp((s) => s.query);
  const matchesOnly = useApp((s) => s.matchesOnly);
  const app = useApp.getState();
  const input = useRef<HTMLInputElement>(null);
  const [days, setDays] = useState(0);
  useEffect(() => input.current?.focus(), []);
  return (
    <div className="findbar" role="search">
      <label className="field">
        <Icon name="search" size={14} />
        <input
          ref={input}
          value={query.text}
          placeholder="Name or path"
          aria-label="Name or path"
          spellCheck={false}
          onChange={(e) => app.setQuery({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Escape") app.setFind(false);
          }}
        />
      </label>
      <label className="field">
        Larger than
        <select value={query.min_size} onChange={(e) => app.setQuery({ min_size: Number(e.target.value) })}>
          {SIZES.map(([label, v]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Older than
        <select
          value={days}
          onChange={(e) => {
            const d = Number(e.target.value);
            setDays(d);
            app.setQuery({ older_than: d ? Math.floor(Date.now() / 1000) - d * 86400 : null });
          }}
        >
          {AGES.map(([label, v]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {KINDS.map((k) => (
        <button key={k} className={`chip ${query.kinds.includes(k) ? "on" : ""}`} aria-pressed={query.kinds.includes(k)} onClick={() => app.toggleKind(k)}>
          <KindDot kind={k} />
          {KIND_NAME[k]}
        </button>
      ))}
      <span className="find-total">
        {result && queryActive(query) && (
          <span>
            <b>{count(result.count)}</b> {result.count === 1 ? "match" : "matches"} · <b>{sizeText(result.bytes)}</b>
          </span>
        )}
        <label style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
          Matches only
          <Switch on={matchesOnly} onChange={(on) => app.setMatchesOnly(on)} label="Show matches only on the map" />
        </label>
        <button className="ghost square" aria-label="Close find" onClick={() => app.setFind(false)}>
          <Icon name="close" size={14} />
        </button>
      </span>
    </div>
  );
}

function Hits({ result }: { result: SearchResult }) {
  const selection = useApp((s) => s.selection);
  const home = useApp((s) => s.boot?.home ?? "");
  const paths = selection.map((s) => s.path);
  if (result.hits.length === 0) {
    return (
      <div className="hits">
        <p className="hits-more">No matches. Try fewer filters.</p>
      </div>
    );
  }
  return (
    <div className="hits" role="listbox" aria-multiselectable aria-label="Matches">
      {result.hits.map((h) => (
        <button
          key={h.path}
          role="option"
          aria-selected={covered(paths, h.path)}
          className={`hit ${covered(paths, h.path) ? "on" : ""}`}
          title="Click to select, ⌘-click to add, double-click to show on the map"
          onClick={(e) => useApp.getState().select({ path: h.path, size: h.size }, e.metaKey)}
          onDoubleClick={() => useApp.getState().openMap(parent(h.path), { path: h.path, size: h.size })}
        >
          <KindDot kind={KINDS[h.kind] ?? "other"} />
          <span className="hit-name">
            <b>{h.name}</b>
            <span>{tilde(parent(h.path), home)}</span>
          </span>
          <Amount bytes={h.size} />
        </button>
      ))}
      {result.count > result.hits.length && (
        <p className="hits-more">
          Showing the {result.hits.length} largest of {count(result.count)}.
        </p>
      )}
    </div>
  );
}

function ContextMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("blur", close);
    };
  }, [close]);
  const run = (fn: () => unknown) => () => {
    close();
    void fn();
  };
  const app = useApp.getState();
  const x = Math.min(menu.x, window.innerWidth - 250);
  const y = Math.min(menu.y, window.innerHeight - 250);
  const move = (e: React.KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus();
    else if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus();
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div ref={ref} className="menu" role="menu" aria-label={menu.name} style={{ left: x, top: y }} onKeyDown={move}>
      <button role="menuitem" onClick={run(() => api.open(menu.path))}>
        Open
      </button>
      <button role="menuitem" onClick={run(() => api.reveal(menu.path))}>
        Reveal in Finder
      </button>
      <button role="menuitem" onClick={run(() => navigator.clipboard.writeText(menu.path))}>
        Copy Path <kbd>⌥⌘C</kbd>
      </button>
      <button role="menuitem" onClick={run(() => api.quickLook(menu.path))}>
        Quick Look <kbd>Space</kbd>
      </button>
      <button role="menuitem" onClick={run(() => app.showDepth(menu.path))}>
        Show Depth
      </button>
      <hr />
      <button
        role="menuitem"
        disabled={menu.blocked !== null}
        onClick={run(() => app.startReview({ rules: [], manual: app.selection.length > 0 ? useApp.getState().selection.map((s) => s.path) : [menu.path] }))}
      >
        Move to Trash… <kbd>⌘⌫</kbd>
      </button>
      {menu.blocked && <p>Not from here: {menu.blocked}.</p>}
    </div>
  );
}

export function MapScreen() {
  const boot = useApp((s) => s.boot)!;
  const progress = useApp((s) => s.progress);
  const mapPath = useApp((s) => s.mapPath);
  const rev = useApp((s) => s.rev);
  const scope = useApp((s) => s.scope);
  const theme = useApp((s) => s.theme);
  const selection = useApp((s) => s.selection);
  const findOpen = useApp((s) => s.findOpen);
  const query = useApp((s) => s.query);
  const matchesOnly = useApp((s) => s.matchesOnly);
  const app = useApp.getState();

  const [view, setView] = useState<View | null>(null);
  const [area, setArea] = useState(0);
  const [hover, setHover] = useState<Tile | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const treemap = useRef<TreemapHandle>(null);
  // One level of large tiles, or two: each folder with what is inside it.
  const [levels, setLevels] = useState(1);
  const active = queryActive(query);
  const filter = matchesOnly && active ? query : null;
  const filterKey = JSON.stringify(filter);
  const scanId = progress?.id ?? 0;
  const scanning = !!progress && !progress.done;
  // Before the map has been measured, go by the window.
  const pixels = area || window.innerWidth * (window.innerHeight - 150);
  const budget = Math.max(400, Math.min(5000, Math.round(pixels / 260)));

  // Read the tiles for the folder in view; while a scan runs, keep reading so the map fills in.
  useEffect(() => {
    if (!mapPath || !scanId) return;
    let stale = false;
    let timer = 0;
    const read = async () => {
      const next = await api.view(mapPath, budget, filter).catch(() => null);
      if (stale) return;
      if (next) setView(next);
      else if (progress && mapPath !== progress.root) app.openMap(progress.root);
      if (!next || next.scanning) timer = window.setTimeout(read, 500);
    };
    void read();
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapPath, scanId, rev, budget, filterKey, scanning]);

  useEffect(() => {
    if (!scanId) setView(null);
  }, [scanId]);

  // Find: a short pause after typing, then ask the scan.
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    if (!findOpen || !active || !scanId) {
      setResult(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      void api.search(query).then((r) => {
        if (!stale) setResult(r);
      });
    }, 160);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, findOpen, scanId, scanning, rev]);

  const paths = selection.map((s) => s.path);
  const total = selection.reduce((n, s) => n + s.size, 0);

  const enter = (path: string) => {
    if (!view || path === view.path) return;
    treemap.current?.willZoom("in", path);
    useApp.setState({ mapPath: path });
  };
  const goTo = (path: string) => {
    if (!view || path === view.path) return;
    if (isInside(view.path, path)) treemap.current?.willZoom("out", view.path);
    useApp.setState({ mapPath: path });
  };
  const leave = () => {
    if (selection.length > 0) return app.clearSelection();
    if (view && view.path !== view.scan_root) goTo(parent(view.path));
  };

  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const s = useApp.getState();
      if (s.overlay) return;
      if (id === "back" && view && view.path !== view.scan_root) goTo(parent(view.path));
      if (id === "review") s.startReview({ rules: [], manual: s.selection.map((p) => p.path) });
      if (id === "copy_path" && s.selection.length > 0) void navigator.clipboard.writeText(s.selection.map((p) => p.path).join("\n"));
    };
    window.addEventListener("app-menu", on);
    return () => window.removeEventListener("app-menu", on);
  });

  const openMenu = async (tile: Tile, x: number, y: number) => {
    if (!hasPath(tile.node)) return;
    if (!covered(paths, tile.path)) app.select({ path: tile.path, size: tile.node.s }, false);
    const state: MenuState = { x, y, path: tile.path, name: tile.node.n, folder: tile.node.t === "d", blocked: undefined };
    setMenu(state);
    const [why] = await api.eligible([tile.path]).catch(() => ["could not be checked"]);
    setMenu((m) => (m && m.path === tile.path ? { ...m, blocked: why ?? null } : m));
  };

  const pickFolder = async () => {
    const path = await api.pickFolder();
    if (path) void app.scan(path);
  };

  const shown = hover ?? null;
  const single = selection.length === 1 ? selection[0] : null;
  const footPath = shown ? shown.path : single ? single.path : (view?.path ?? "");
  const footSize = shown ? shown.node.s : single ? single.size : (view?.root.s ?? 0);
  const footNote = shown
    ? shown.node.t === "o"
      ? `${count(shown.node.i)} small items in ${shown.node.n === "Others" ? baseName(shown.path) : shown.node.n}`
      : shown.node.t === "x"
        ? "No access. macOS keeps this folder closed."
        : shown.node.t === "c"
          ? "In iCloud, not on this Mac"
          : shown.node.t === "v"
            ? "On another disk, not counted"
            : shown.node.m === 1
              ? "Can be cleared from the Clean screen"
              : null
    : null;

  const empty = view && (view.root.c?.length ?? 0) === 0;

  return (
    <div className="map">
      <div className="head" data-tauri-drag-region>
        {view ? <Crumbs view={view} onGo={goTo} /> : <h1>Map</h1>}
        <div className="head-space" data-tauri-drag-region />
        {scanning && progress && (
          <span className="muted" role="status" style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            Scanning · <Amount bytes={progress.bytes} />
            <button className="ghost" onClick={() => app.cancel()}>
              Stop
            </button>
          </span>
        )}
        <div className="seg" role="group" aria-label="What to scan">
          <button className={scope === "home" ? "on" : ""} onClick={() => void app.scan("home")}>
            Home
          </button>
          <button className={scope === "mac" ? "on" : ""} onClick={() => void app.scan("mac")}>
            This Mac
          </button>
          <button className={scope !== "home" && scope !== "mac" ? "on" : ""} onClick={() => void pickFolder()} title="Open Folder… ⌘O">
            Folder…
          </button>
        </div>
        <button
          className={`ghost square ${levels === 2 ? "on" : ""}`}
          title={levels === 2 ? "Show folders only" : "Show what is inside each folder"}
          aria-label="Show what is inside each folder"
          aria-pressed={levels === 2}
          onClick={() => setLevels(levels === 2 ? 1 : 2)}
        >
          <Icon name="box" />
        </button>
        <button className="ghost square" title="Rescan ⌘R" aria-label="Rescan" disabled={!progress} onClick={() => void app.scan()}>
          <Icon name="refresh" />
        </button>
        <button className={`ghost square ${findOpen ? "on" : ""}`} title="Find ⌘F" aria-label="Find" aria-pressed={findOpen} onClick={() => app.setFind(!findOpen)}>
          <Icon name="search" />
        </button>
      </div>

      {findOpen ? <FindBar result={result} /> : <div />}

      <div className="map-body">
        {!progress ? (
          <Empty icon="map" title="Nothing scanned yet">
            <p>The map draws every folder as a tile, sized by the space it takes.</p>
            <button className="btn primary" onClick={() => void app.scan("home")}>
              Scan home folder
            </button>
          </Empty>
        ) : !view ? (
          <div className="stage" />
        ) : (
          <div style={{ position: "relative", minHeight: 0, display: "grid" }}>
            <Treemap
              ref={treemap}
              root={view.root}
              rootPath={view.path}
              theme={theme}
              selected={paths}
              levels={levels}
              onSize={setArea}
              onHover={setHover}
              onPick={(tile, additive) => {
                if (hasPath(tile.node)) app.select({ path: tile.path, size: tile.node.s }, additive);
              }}
              onEnter={enter}
              onLeave={leave}
              onMenu={(t, x, y) => void openMenu(t, x, y)}
              onQuickLook={(t) => hasPath(t.node) && void api.quickLook(t.path)}
            />
            {empty && (
              <div className="stage-state">
                {scanning ? (
                  <Empty icon="map" title="Scanning…">
                    <p>Tiles appear as folders are measured.</p>
                  </Empty>
                ) : filter ? (
                  <Empty icon="search" title="No matches here">
                    <p>Nothing in this folder fits the filters.</p>
                    <button className="btn" onClick={() => app.setMatchesOnly(false)}>
                      Show everything
                    </button>
                  </Empty>
                ) : progress.cancelled ? (
                  <Empty icon="stop" title="Scan stopped">
                    <p>This folder was not measured.</p>
                    <button className="btn primary" onClick={() => void app.scan()}>
                      Scan again
                    </button>
                  </Empty>
                ) : (
                  <Empty icon="folder" title="This folder is empty" />
                )}
              </div>
            )}
          </div>
        )}
        {findOpen && result && active && <Hits result={result} />}
      </div>

      {progress?.done && progress.no_access > 0 && hover?.node.t === "x" ? (
        <div style={{ padding: "10px 14px 0" }}>
          <AccessNotice count={progress.no_access} />
        </div>
      ) : (
        <div />
      )}

      <div className="footer">
        <div className="footer-path">
          {view && (
            <>
              <Amount bytes={footSize} />
              <span className="selectable">{tilde(footPath, boot.home)}</span>
              {footNote && <span>· {footNote}</span>}
            </>
          )}
        </div>
        {selection.length > 0 ? (
          <div className="selbar">
            <span>
              {selection.length} selected · <Amount bytes={total} />
            </span>
            {single && (
              <button className="btn" onClick={() => app.showDepth(single.path)}>
                <Icon name="layers" /> Depth
              </button>
            )}
            <button className="btn" onClick={() => app.startReview({ rules: [], manual: paths })} title="⌘⌫">
              <Icon name="trash" /> Move to Trash…
            </button>
          </div>
        ) : (
          <div className="legend" aria-label="Colours">
            {KINDS.map((k) => (
              <span key={k} className="kind-tag">
                <KindDot kind={k} />
                {KIND_NAME[k]}
              </span>
            ))}
          </div>
        )}
      </div>
      {menu && <ContextMenu menu={menu} close={() => setMenu(null)} />}
    </div>
  );
}
