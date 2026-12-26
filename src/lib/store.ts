import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import {
  api,
  type Boot,
  type Findings,
  type Kind,
  type Progress,
  type Query,
  type RemovalRequest,
  type Settings,
  type Status,
} from "./api";
import { toggle } from "./selection";
import { UI, type Theme } from "./tokens";

export type Screen = "clean" | "map" | "worktrees";
export type Overlay = null | "review" | "depth" | "settings" | "updates";

export interface Picked {
  path: string;
  size: number;
}

export const EMPTY_QUERY: Query = { text: "", kinds: [], min_size: 0, older_than: null };

export function queryActive(q: Query): boolean {
  return q.text.trim() !== "" || q.kinds.length > 0 || q.min_size > 0 || q.older_than !== null;
}

interface State {
  boot: Boot | null;
  failed: string | null;
  settings: Settings;
  theme: Theme;
  status: Status | null;
  screen: Screen;
  overlay: Overlay;
  scope: string;
  progress: Progress | null;
  findings: Findings | null;
  ticked: string[];
  /** Folder the map shows. */
  mapPath: string | null;
  /** Bumped when the map must read its tiles again. */
  rev: number;
  selection: Picked[];
  findOpen: boolean;
  query: Query;
  matchesOnly: boolean;
  review: RemovalRequest | null;
  depth: string | null;
  autostart: boolean;

  init(): Promise<void>;
  go(screen: Screen): void;
  show(overlay: Overlay): void;
  scan(scope?: string): Promise<void>;
  cancel(): void;
  loadFindings(): Promise<void>;
  tick(id: string, on: boolean): void;
  tickMany(ids: string[], on: boolean): void;
  openMap(path: string, select?: Picked): void;
  select(item: Picked, additive: boolean): void;
  clearSelection(): void;
  setQuery(patch: Partial<Query>): void;
  toggleKind(kind: Kind): void;
  setFind(open: boolean): void;
  setMatchesOnly(on: boolean): void;
  startReview(request: RemovalRequest): void;
  showDepth(path: string): void;
  saveSettings(patch: Partial<Settings>): Promise<void>;
  setAutostart(on: boolean): Promise<void>;
  afterRemoval(): void;
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function resolve(setting: string): Theme {
  return setting === "light" || setting === "dark" ? setting : systemTheme();
}

/** The interface colours live in tokens.ts; this hands them to CSS. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  // The window itself follows, so the sidebar material and the title bar buttons match.
  void getCurrentWindow().setTheme(theme).catch(() => {});
  for (const [name, value] of Object.entries(UI[theme])) {
    root.style.setProperty(`--${name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}`, value);
  }
}

export const useApp = create<State>((set, get) => ({
  boot: null,
  failed: null,
  settings: { theme: "auto", menu_bar: false, gh_check: false },
  theme: systemTheme(),
  status: null,
  screen: "clean",
  overlay: null,
  scope: "home",
  progress: null,
  findings: null,
  ticked: [],
  mapPath: null,
  rev: 0,
  selection: [],
  findOpen: false,
  query: EMPTY_QUERY,
  matchesOnly: false,
  review: null,
  depth: null,
  autostart: false,

  async init() {
    try {
      const boot = await api.boot();
      const theme = resolve(boot.settings.theme);
      applyTheme(theme);
      set({
        boot,
        settings: boot.settings,
        theme,
        status: boot.status,
        autostart: boot.autostart,
        mapPath: boot.home,
      });
      const running = await api.scanProgress();
      if (running) {
        set({ progress: running, scope: running.root === boot.home ? "home" : running.root === "/" ? "mac" : running.root });
        if (running.done) await get().loadFindings();
      }
    } catch (e) {
      set({ failed: String(e) });
    }
  },

  go(screen) {
    set({ screen, overlay: null });
  },

  show(overlay) {
    set({ overlay });
  },

  async scan(scope) {
    const before = get().scope;
    const next = scope ?? before;
    try {
      const progress = await api.startScan(next);
      set((s) => ({
        scope: next,
        progress,
        failed: null,
        findings: null,
        ticked: [],
        selection: [],
        // A rescan keeps the folder being looked at; a new scope starts at its root.
        mapPath: next === before && s.progress?.root === progress.root && s.mapPath ? s.mapPath : progress.root,
        rev: s.rev + 1,
      }));
      // A small folder can finish before this reply arrives, and its last events were
      // then answered too early. Ask once for where the scan really is.
      const now = await api.scanProgress();
      if (now && now.id === progress.id && now.done) {
        set({ progress: now });
        if (!now.cancelled) await get().loadFindings();
      }
    } catch (e) {
      set({ failed: String(e) });
    }
  },

  cancel() {
    void api.cancelScan();
  },

  async loadFindings() {
    const findings = await api.findings();
    set((s) => {
      // Keep the person's ticks for rows that are still there; new safe rows start ticked.
      const known = new Set(s.findings?.findings.map((f) => f.id) ?? []);
      const present = new Set(findings.findings.map((f) => f.id));
      const kept = s.ticked.filter((id) => present.has(id));
      const fresh = findings.ticked.filter((id) => !known.has(id));
      return { findings, ticked: s.findings ? [...new Set([...kept, ...fresh])] : findings.ticked };
    });
  },

  tick(id, on) {
    set((s) => ({ ticked: on ? [...new Set([...s.ticked, id])] : s.ticked.filter((t) => t !== id) }));
  },

  tickMany(ids, on) {
    set((s) => ({ ticked: on ? [...new Set([...s.ticked, ...ids])] : s.ticked.filter((t) => !ids.includes(t)) }));
  },

  openMap(path, select) {
    set({ screen: "map", overlay: null, mapPath: path, selection: select ? [select] : [] });
  },

  select(item, additive) {
    set((s) => {
      const paths = s.selection.map((p) => p.path);
      const next = additive ? toggle(paths, item.path) : [item.path];
      const sizes = new Map(s.selection.map((p) => [p.path, p.size]));
      sizes.set(item.path, item.size);
      return { selection: next.map((path) => ({ path, size: sizes.get(path) ?? 0 })) };
    });
  },

  clearSelection() {
    set({ selection: [] });
  },

  setQuery(patch) {
    set((s) => ({ query: { ...s.query, ...patch } }));
  },

  toggleKind(kind) {
    set((s) => {
      const kinds = s.query.kinds.includes(kind)
        ? s.query.kinds.filter((k) => k !== kind)
        : [...s.query.kinds, kind];
      return { query: { ...s.query, kinds } };
    });
  },

  setFind(open) {
    set(open ? { findOpen: true, screen: "map", overlay: null } : { findOpen: false, query: EMPTY_QUERY, matchesOnly: false });
  },

  setMatchesOnly(on) {
    set({ matchesOnly: on });
  },

  startReview(request) {
    if (request.rules.length + request.manual.length === 0) return;
    set({ review: request, overlay: "review" });
  },

  showDepth(path) {
    set({ depth: path, overlay: "depth" });
  },

  async saveSettings(patch) {
    const settings = await api.setSettings({ ...get().settings, ...patch });
    const theme = resolve(settings.theme);
    applyTheme(theme);
    set({ settings, theme });
  },

  async setAutostart(on) {
    try {
      set({ autostart: await api.setAutostart(on) });
    } catch {
      set({ autostart: false });
    }
  },

  afterRemoval() {
    set((s) => ({ selection: [], rev: s.rev + 1 }));
  },
}));

/** Follow the system when the setting says so. */
export function watchSystemTheme() {
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const on = () => {
    const s = useApp.getState();
    if (s.settings.theme === "auto") {
      const theme = systemTheme();
      applyTheme(theme);
      useApp.setState({ theme });
    }
  };
  media.addEventListener("change", on);
  return () => media.removeEventListener("change", on);
}

