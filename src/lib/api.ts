import { invoke } from "@tauri-apps/api/core";

export type Kind =
  | "caches"
  | "developer"
  | "video"
  | "images"
  | "audio"
  | "archives"
  | "documents"
  | "system"
  | "other";

export const KINDS: Kind[] = [
  "caches",
  "developer",
  "video",
  "images",
  "audio",
  "archives",
  "documents",
  "system",
  "other",
];

export const KIND_NAME: Record<Kind, string> = {
  caches: "Caches",
  developer: "Developer",
  video: "Video",
  images: "Images",
  audio: "Audio",
  archives: "Archives",
  documents: "Documents",
  system: "System",
  other: "Other",
};

/** d folder, f file, o others, x no access, c cloud, v other volume */
export type TileType = "d" | "f" | "o" | "x" | "c" | "v";

export interface VNode {
  n: string;
  s: number;
  k: Kind;
  t: TileType;
  c?: VNode[];
  /** 1: a rule can clear this. 2: something inside can be cleared. */
  m?: number;
  i: number;
  mt: number;
}

export interface View {
  path: string;
  root: VNode;
  scanning: boolean;
  scan_root: string;
}

export interface Progress {
  id: number;
  root: string;
  bytes: number;
  files: number;
  dirs: number;
  current: string;
  done: boolean;
  cancelled: boolean;
  elapsed_ms: number;
  no_access: number;
}

export interface Disk {
  total: number;
  used: number;
  free: number;
}

export interface Summary {
  freeable: number | null;
  scan_time: number;
  free: number;
}

export interface Status {
  disk: Disk;
  summary: Summary;
  freeable: number | null;
}

export interface Settings {
  theme: "auto" | "dark" | "light";
  menu_bar: boolean;
  gh_check: boolean;
}

export interface Boot {
  home: string;
  version: string;
  dev: boolean;
  sandbox: boolean;
  settings: Settings;
  status: Status;
  autostart: boolean;
  demo: string | null;
  updates_configured: boolean;
}

export type Group =
  | "app_caches"
  | "browsers"
  | "logs"
  | "xcode"
  | "build"
  | "packages"
  | "models"
  | "docker"
  | "debug"
  | "trash"
  | "downloads"
  | "backups"
  | "admin";

export type Risk = "safe" | "check" | "yours";

export interface Finding {
  id: string;
  group: Group;
  title: string;
  what: string;
  after: string;
  risk: Risk;
  method: { kind: string };
  method_label: string;
  paths: string[];
  size: number;
  at_least: boolean;
  status: { state: "ready" | "no_access" | "needs_admin" | "unavailable"; why?: string };
  quit: string[];
  app: string | null;
}

export interface Findings {
  findings: Finding[];
  freeable: number;
  ticked: string[];
  scanned: boolean;
  no_access: string[];
  in_use: string[];
}

export interface Query {
  text: string;
  kinds: Kind[];
  min_size: number;
  older_than: number | null;
}

export interface Hit {
  size: number;
  path: string;
  name: string;
  kind: number;
  dir: boolean;
  mtime: number;
}

export interface SearchResult {
  hits: Hit[];
  count: number;
  bytes: number;
}

export type ItemState = "planned" | "removed" | "partly" | "skipped" | "refused" | "failed";

export interface Item {
  id: string;
  title: string;
  how: string;
  permanent: boolean;
  paths: string[];
  size: number;
  state: ItemState;
  freed: number;
  trashed: number;
  notes: string[];
}

export interface Outcome {
  dry_run: boolean;
  items: Item[];
  freed: number;
  trashed: number;
}

export interface Plan {
  token: string;
  outcome: Outcome;
  rehearsal: boolean;
}

export interface RemovalRequest {
  rules: string[];
  manual: string[];
}

export interface Layer {
  path: string;
  name: string;
  size: number;
  kind: Kind;
  focus: string;
  tiles: VNode[];
}

export interface Pr {
  number: number;
  state: string;
  title: string;
  url: string;
}

export interface Worktree {
  path: string;
  main: boolean;
  branch: string | null;
  head: string;
  size: number | null;
  commit_time: number | null;
  commit_subject: string | null;
  merged: boolean | null;
  locked: boolean;
  missing: boolean;
  pr: Pr | null;
}

export interface Repo {
  path: string;
  name: string;
  default_branch: string | null;
  worktrees: Worktree[];
  size: number;
}

export interface WorktreeReport {
  repos: Repo[];
  git: boolean;
  gh_note: string | null;
}

export interface UpdateInfo {
  configured: boolean;
  available: boolean;
  current: string;
  version: string | null;
  notes: string | null;
  date: string | null;
}

export const api = {
  boot: () => invoke<Boot>("boot"),
  status: () => invoke<Status>("get_status"),
  startScan: (scope: string) => invoke<Progress>("start_scan", { scope }),
  cancelScan: () => invoke<void>("cancel_scan"),
  scanProgress: () => invoke<Progress | null>("scan_progress"),
  view: (path: string, budget: number, query: Query | null) =>
    invoke<View | null>("view", { path, budget, query }),
  search: (query: Query) => invoke<SearchResult>("search", { query }),
  trace: (path: string) => invoke<Layer[]>("trace", { path }),
  findings: () => invoke<Findings>("findings"),
  plan: (request: RemovalRequest) => invoke<Plan>("plan_removal", { request }),
  execute: (token: string) => invoke<Outcome>("execute_removal", { token }),
  eligible: (paths: string[]) => invoke<(string | null)[]>("eligible", { paths }),
  open: (path: string) => invoke<void>("open_path", { path }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  quickLook: (path: string) => invoke<void>("quick_look", { path }),
  fullDiskAccess: () => invoke<void>("open_full_disk_access"),
  pickFolder: () => invoke<string | null>("pick_folder"),
  worktrees: () => invoke<WorktreeReport>("worktrees"),
  setSettings: (settings: Settings) => invoke<Settings>("set_settings", { settings }),
  setAutostart: (on: boolean) => invoke<boolean>("set_autostart", { on }),
  showMain: (screen?: string) => invoke<void>("show_main", { screen: screen ?? null }),
  quit: () => invoke<void>("quit"),
  checkUpdate: () => invoke<UpdateInfo>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  restart: () => invoke<void>("restart"),
};
