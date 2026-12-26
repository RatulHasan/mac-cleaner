import { describe, expect, it } from "vitest";
import { KINDS } from "./api";
import { PANE, paneColor } from "./paint";
import { contrast, hex, HOVER_LIFT, MAX_TILE_DEPTH, oklch, over, SPECIAL, swatch, tileColor, UI, type Theme } from "./tokens";

const THEMES: Theme[] = ["dark", "light"];
const AA = 4.5;
const AA_GRAPHIC = 3;

describe("colour", () => {
  it("converts OKLCH to sRGB", () => {
    expect(hex(oklch(1, 0, 0))).toBe("#ffffff");
    expect(hex(oklch(0, 0, 0))).toBe("#000000");
    // Reference value for a mid blue.
    expect(hex(oklch(0.5, 0.1, 250))).toMatch(/^#3[0-9a-f]6[0-9a-f]9[0-9a-f]$/);
  });

  it("gives name and size AA contrast on every tile, at its lightest and darkest point, pointer included", () => {
    const rows: string[] = [];
    let worst = Infinity;
    for (const theme of THEMES) {
      for (const kind of KINDS) {
        for (let depth = 0; depth < MAX_TILE_DEPTH + 1; depth++) {
          const c = tileColor(kind, depth, theme);
          // Every colour the text can sit on: both ends of the gradient, the glow, an open
          // folder's tray, and each of those under the light the pointer adds.
          const grounds = [c.top, c.bottom, c.light, c.tray];
          const lit = grounds.map((g) => over("#ffffff", g, HOVER_LIFT));
          const ratio = Math.min(...[...grounds, ...lit].map((g) => contrast(c.ink, g)));
          worst = Math.min(worst, ratio);
          rows.push(`${theme} ${kind} d${depth} ${c.top}→${c.bottom} glow ${c.light} ${ratio.toFixed(2)}`);
          expect(ratio, rows[rows.length - 1]).toBeGreaterThanOrEqual(AA);
        }
      }
      const s = SPECIAL[theme];
      expect(contrast(s.ink, s.fill)).toBeGreaterThanOrEqual(AA);
      expect(contrast(s.ink, s.stripe)).toBeGreaterThanOrEqual(AA);
    }
    console.log(`lowest tile text contrast: ${worst.toFixed(2)}:1 over ${rows.length} tiles`);
  });

  it("keeps AA contrast on a tile inside a folder of any other kind, pointer included", () => {
    let worst = Infinity;
    for (const theme of THEMES) {
      for (const outer of KINDS) {
        const folder = tileColor(outer, 0, theme);
        for (const inner of KINDS) {
          const c = tileColor(inner, 1, theme);
          // The pane is a wash over the folder, so the text sits on a mix of the two; on
          // hover the pane rises toward its own brightest colour.
          const rise = theme === "dark" ? c.light : c.bottom;
          for (const under of [folder.top, folder.bottom, folder.light]) {
            const pane = over(paneColor(c, theme), under, PANE);
            for (const ground of [pane, rise]) {
              const ratio = Math.min(contrast(c.ink, ground), contrast(c.ink, over("#ffffff", ground, HOVER_LIFT)));
              worst = Math.min(worst, ratio);
              expect(ratio, `${theme} ${inner} in ${outer}`).toBeGreaterThanOrEqual(AA);
            }
          }
        }
      }
    }
    console.log(`lowest contrast inside a folder: ${worst.toFixed(2)}:1`);
  });

  it("keeps interface text and marks readable", () => {
    for (const theme of THEMES) {
      const u = UI[theme];
      for (const bg of [u.bg, u.side, u.surface, u.raised]) {
        expect(contrast(u.text, bg)).toBeGreaterThanOrEqual(AA);
        expect(contrast(u.muted, bg)).toBeGreaterThanOrEqual(AA);
        expect(contrast(u.accent, bg)).toBeGreaterThanOrEqual(AA);
        expect(contrast(u.warn, bg)).toBeGreaterThanOrEqual(AA);
        expect(contrast(u.danger, bg)).toBeGreaterThanOrEqual(AA);
        expect(contrast(u.yours, bg)).toBeGreaterThanOrEqual(AA);
      }
      expect(contrast(u.onAccent, u.accent)).toBeGreaterThanOrEqual(AA);
      for (const kind of KINDS) {
        expect(contrast(swatch(kind, theme), u.surface), `${theme} ${kind}`).toBeGreaterThanOrEqual(AA_GRAPHIC);
      }
    }
  });

  it("gives each kind its own colour", () => {
    for (const theme of THEMES) {
      const seen = new Set(KINDS.map((k) => swatch(k, theme)));
      expect(seen.size).toBe(KINDS.length);
    }
  });
});
