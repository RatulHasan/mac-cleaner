/** Sizes the way macOS shows them: decimal units, one decimal under 100. */
export interface Size {
  num: string;
  unit: string;
}

const UNITS = ["bytes", "KB", "MB", "GB", "TB"];

export function size(bytes: number): Size {
  if (!Number.isFinite(bytes) || bytes <= 0) return { num: "0", unit: "KB" };
  if (bytes < 1000) return { num: String(Math.round(bytes)), unit: "bytes" };
  let v = bytes;
  let u = 0;
  while (v >= 999.5 && u < UNITS.length - 1) {
    v /= 1000;
    u += 1;
  }
  const num = v >= 100 || u === 1 ? String(Math.round(v)) : trimZero(v.toFixed(v >= 10 ? 1 : 2));
  return { num, unit: UNITS[u] };
}

function trimZero(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

export function sizeText(bytes: number): string {
  const s = size(bytes);
  return `${s.num} ${s.unit}`;
}

export function count(n: number): string {
  return n.toLocaleString("en-US");
}

export function share(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  const p = (part / whole) * 100;
  if (p > 0 && p < 1) return "under 1%";
  return `${Math.round(p)}%`;
}

export function ago(unixSeconds: number, now = Date.now()): string {
  if (!unixSeconds) return "never";
  const s = Math.max(0, Math.floor(now / 1000 - unixSeconds));
  if (s < 60) return "just now";
  const units: [number, string][] = [
    [60, "minute"],
    [3600, "hour"],
    [86400, "day"],
    [86400 * 30, "month"],
    [86400 * 365, "year"],
  ];
  let best = units[0];
  for (const u of units) if (s >= u[0]) best = u;
  const n = Math.floor(s / best[0]);
  return `${n} ${best[1]}${n === 1 ? "" : "s"} ago`;
}

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/** `/Users/me/Movies/a.mov` → `~/Movies/a.mov` */
export function tilde(path: string, home: string): string {
  if (path === home) return "~";
  return path.startsWith(home + "/") ? "~" + path.slice(home.length) : path;
}

export function parent(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

export function baseName(path: string): string {
  return path === "/" ? "This Mac" : path.slice(path.lastIndexOf("/") + 1);
}

export function join(dir: string, name: string): string {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

/** Cut a string in the middle so both ends stay readable. */
export function middle(text: string, max: number): string {
  if (text.length <= max) return text;
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep * 0.6);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}
