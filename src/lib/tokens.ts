/**
 * Colour. One hue family per kind of data, the same on the map, in lists, in the depth
 * view and in the menu bar panel. Tile colours are built in OKLCH and converted to sRGB
 * hex. On dark, each tile is lit as brightly as its text allows: the brightest point is
 * found by search, not picked by eye. `tokens.test.ts` checks every tile with numbers.
 */
import type { Kind } from "./api";

export type Theme = "dark" | "light";

/** Hue angle and chroma per kind. The interface itself has no hue: colour means data. */
export const HUE: Record<Kind, { h: number; c: number }> = {
  caches: { h: 52, c: 0.16 },
  developer: { h: 262, c: 0.19 },
  video: { h: 338, c: 0.2 },
  images: { h: 18, c: 0.2 },
  audio: { h: 300, c: 0.2 },
  archives: { h: 92, c: 0.13 },
  documents: { h: 200, c: 0.11 },
  system: { h: 255, c: 0.04 },
  other: { h: 285, c: 0.012 },
};

function linear(l: number, c: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3];
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

export function oklch(l: number, c: number, hDeg: number): [number, number, number] {
  const lin = linear(l, c, hDeg);
  const gamma = (v: number) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  };
  return [gamma(lin[0]), gamma(lin[1]), gamma(lin[2])];
}

/** The same colour with its chroma pulled in until the screen can show it, so the hue holds. */
export function shown(l: number, c: number, h: number): string {
  let chroma = c;
  for (let i = 0; i < 40; i++) {
    if (linear(l, chroma, h).every((v) => v >= -0.0005 && v <= 1.0005)) break;
    chroma *= 0.94;
  }
  return hex(oklch(l, chroma, h));
}

export function hex(rgb: [number, number, number]): string {
  return "#" + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

export function parseHex(color: string): [number, number, number] {
  const n = parseInt(color.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** `top` laid over `under` at `alpha`, as the canvas does it. */
export function over(top: string, under: string, alpha: number): string {
  const [a, b] = [parseHex(top), parseHex(under)];
  return hex([0, 1, 2].map((i) => a[i] * alpha + b[i] * (1 - alpha)) as [number, number, number]);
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
  /** Where the name and size sit. */
  top: string;
  /** The far end of the tile's gradient. */
  bottom: string;
  /** The brightest (dark theme) or palest (light theme) point of the glow. */
  light: string;
  /** A folder drawn open: the quiet tray its tiles sit in. */
  tray: string;
  ink: string;
  /** Hairline round the tile. */
  edge: string;
}

export const MAX_TILE_DEPTH = 4;

const INK: Record<Theme, string> = { dark: "#ffffff", light: "#15161a" };

/** The pointer lays this much white over the tile it is on. */
export const HOVER_LIFT = 0.1;
/** Text stays at or above this on the lit tile, pointer included. */
const FLOOR = 4.6;

/** On dark: the lightest this hue can go and still carry white text under the pointer. */
function brightest(c: number, h: number): number {
  let lo = 0.3;
  let hi = 0.8;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (contrast(INK.dark, over("#ffffff", shown(mid, c, h), HOVER_LIFT)) >= FLOOR) lo = mid;
    else hi = mid;
  }
  return lo;
}

const cache = new Map<string, TileColor>();

export function tileColor(kind: Kind, depth: number, theme: Theme): TileColor {
  const d = Math.min(depth, MAX_TILE_DEPTH - 1);
  const key = `${kind}:${d}:${theme}`;
  let c = cache.get(key);
  if (!c) {
    const { h, c: chroma } = HUE[kind];
    if (theme === "dark") {
      // Deeper tiles are a touch dimmer, so a folder's contents read as one group.
      const peak = brightest(chroma, h) - 0.012 * d;
      c = {
        top: shown(peak - 0.25, chroma * 0.78, h),
        bottom: shown(peak - 0.07, chroma, h),
        light: shown(peak, chroma, h),
        tray: shown(0.215 + 0.012 * d, chroma * 0.3, h),
        ink: INK.dark,
        edge: shown(peak + 0.14, chroma * 0.7, h),
      };
    } else {
      const step = 0.014 * d;
      c = {
        top: shown(0.925 - step, chroma * 0.42, h),
        bottom: shown(0.8 - step, chroma * 0.78, h),
        light: shown(0.955, chroma * 0.3, h),
        tray: shown(0.955 - 0.008 * d, chroma * 0.16, h),
        ink: INK.light,
        edge: shown(0.66, chroma * 0.8, h),
      };
    }
    cache.set(key, c);
  }
  return c;
}

/** Tiles that are not data: folders the app could not read, cloud placeholders, other disks. */
export const SPECIAL: Record<Theme, { fill: string; stripe: string; ink: string }> = {
  dark: { fill: "#1f2026", stripe: "#2a2b33", ink: "#e9eaee" },
  light: { fill: "#e8e6e1", stripe: "#dbd8d1", ink: "#22252a" },
};

/** One solid swatch per kind for legends, dots, bars and the menu bar panel. */
export function swatch(kind: Kind, theme: Theme): string {
  const { h, c } = HUE[kind];
  return theme === "dark" ? shown(0.74, c, h) : shown(0.58, c, h);
}

/**
 * Interface colours. Mirrored as CSS variables in styles.css. Danger is Apple's system red:
 * the bright one for text and marks on dark, the deeper accessible one where white text
 * sits on it or it sits on a light ground. The bright red cannot carry white text at AA.
 */
export const UI = {
  dark: {
    bg: "#0b0b0e",
    side: "#101014",
    surface: "#15151a",
    raised: "#1d1d24",
    line: "#27272f",
    text: "#f1f1f4",
    muted: "#a0a0ad",
    accent: "#f4f4f7",
    onAccent: "#0b0b0e",
    warn: "#f3b755",
    danger: "#ff453a",
    dangerFill: "#d70015",
    onDanger: "#ffffff",
    yours: "#b9adff",
  },
  light: {
    bg: "#f6f5f2",
    side: "#edebe6",
    surface: "#ffffff",
    raised: "#f3f1ed",
    line: "#dfdcd5",
    text: "#15161a",
    muted: "#595c66",
    accent: "#17181c",
    onAccent: "#ffffff",
    warn: "#855600",
    danger: "#d70015",
    dangerFill: "#d70015",
    onDanger: "#ffffff",
    yours: "#5443c6",
  },
} as const;
