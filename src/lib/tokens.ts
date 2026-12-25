/**
 * Colour. One hue family per kind of data, the same on the map, in lists, in the depth
 * view and in the menu bar panel. Tile colours are built in OKLCH so every kind has the
 * same lightness at the same depth, then converted to sRGB hex. `tokens.test.ts` checks
 * the text contrast of every tile with numbers.
 */
import type { Kind } from "./api";

export type Theme = "dark" | "light";

/** Hue angle and chroma per kind. Green is kept for "can be freed". */
export const HUE: Record<Kind, { h: number; c: number }> = {
  caches: { h: 58, c: 0.125 },
  developer: { h: 256, c: 0.13 },
  video: { h: 332, c: 0.135 },
  images: { h: 14, c: 0.135 },
  audio: { h: 296, c: 0.135 },
  archives: { h: 98, c: 0.105 },
  documents: { h: 196, c: 0.095 },
  system: { h: 250, c: 0.03 },
  other: { h: 70, c: 0.012 },
};

export function oklch(l: number, c: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3];
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  const gamma = (v: number) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  };
  return [gamma(lin[0]), gamma(lin[1]), gamma(lin[2])];
}

export function hex(rgb: [number, number, number]): string {
  return "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

export function parseHex(color: string): [number, number, number] {
  const n = parseInt(color.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** WCAG relative luminance of an sRGB colour. */
export function luminance(color: string): number {
  const lin = parseHex(color).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export interface TileColor {
  /** Gradient start (top left) and end (bottom right). */
  from: string;
  to: string;
  ink: string;
  /** Hairline that separates a tile from its parent. */
  edge: string;
}

export const MAX_TILE_DEPTH = 4;

const INK: Record<Theme, string> = { dark: "#ffffff", light: "#14161a" };

/** Lightness of a tile's gradient start. Deeper tiles step toward the ink's opposite. */
function tileLightness(theme: Theme, depth: number): [number, number] {
  const d = Math.min(depth, MAX_TILE_DEPTH - 1);
  return theme === "dark" ? [0.39 + 0.036 * d, 0.31 + 0.036 * d] : [0.925 - 0.032 * d, 0.865 - 0.032 * d];
}

const cache = new Map<string, TileColor>();

export function tileColor(kind: Kind, depth: number, theme: Theme): TileColor {
  const key = `${kind}:${Math.min(depth, MAX_TILE_DEPTH - 1)}:${theme}`;
  let c = cache.get(key);
  if (!c) {
    const { h, c: chroma } = HUE[kind];
    const [l1, l2] = tileLightness(theme, depth);
    const k = theme === "dark" ? 1 : 0.62;
    c = {
      from: hex(oklch(l1, chroma * k, h)),
      to: hex(oklch(l2, chroma * k * 1.05, h)),
      ink: INK[theme],
      edge: hex(oklch(theme === "dark" ? l1 + 0.12 : l2 - 0.14, chroma * k * 0.8, h)),
    };
    cache.set(key, c);
  }
  return c;
}

/** Tiles that are not data: folders the app could not read, cloud placeholders, other disks. */
export const SPECIAL: Record<Theme, { fill: string; stripe: string; ink: string }> = {
  dark: { fill: "#23262c", stripe: "#2e323a", ink: "#e9ebef" },
  light: { fill: "#e9e7e1", stripe: "#dcd9d1", ink: "#22252a" },
};

/** One solid swatch per kind for legends, dots, bars and the menu bar panel. */
export function swatch(kind: Kind, theme: Theme): string {
  const { h, c } = HUE[kind];
  return theme === "dark" ? hex(oklch(0.72, c * 1.05, h)) : hex(oklch(0.56, c * 1.1, h));
}

/** Interface colours. Mirrored as CSS variables in styles.css. */
export const UI = {
  dark: {
    bg: "#0d0e11",
    surface: "#14161a",
    raised: "#1b1e24",
    line: "#272b33",
    text: "#eceef2",
    muted: "#9da4b0",
    accent: "#4bd6a2",
    onAccent: "#06251a",
    warn: "#f0b04e",
    danger: "#ff7a6b",
    yours: "#b3a8ff",
  },
  light: {
    bg: "#f5f4f0",
    surface: "#ffffff",
    raised: "#fbfaf8",
    line: "#e2dfd8",
    text: "#16181c",
    muted: "#5a606b",
    accent: "#0c7453",
    onAccent: "#ffffff",
    warn: "#8a5a00",
    danger: "#b3261e",
    yours: "#5546c7",
  },
} as const;
