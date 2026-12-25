import { describe, expect, it } from "vitest";
import { squarify } from "./squarify";

describe("squarify", () => {
  it("fills the rectangle with areas in proportion", () => {
    const sizes = [84, 54, 36, 26, 16, 14, 10];
    const box = { x: 10, y: 20, w: 900, h: 500 };
    const rects = squarify(sizes, box);
    const total = sizes.reduce((a, b) => a + b, 0);
    let area = 0;
    rects.forEach((r, i) => {
      area += r.w * r.h;
      expect(r.w * r.h).toBeCloseTo((sizes[i] / total) * box.w * box.h, 3);
      expect(r.x).toBeGreaterThanOrEqual(box.x - 1e-6);
      expect(r.y).toBeGreaterThanOrEqual(box.y - 1e-6);
      expect(r.x + r.w).toBeLessThanOrEqual(box.x + box.w + 1e-6);
      expect(r.y + r.h).toBeLessThanOrEqual(box.y + box.h + 1e-6);
    });
    expect(area).toBeCloseTo(box.w * box.h, 3);
  });

  it("keeps tiles close to square", () => {
    const rects = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, w: 600, h: 400 });
    const ratios = rects.map((r) => Math.max(r.w / r.h, r.h / r.w));
    expect(Math.max(...ratios)).toBeLessThan(3.1);
  });

  it("survives empty input and lays out 5,000 tiles quickly", () => {
    expect(squarify([], { x: 0, y: 0, w: 10, h: 10 })).toEqual([]);
    expect(squarify([0, 0], { x: 0, y: 0, w: 10, h: 10 })).toHaveLength(2);
    const sizes = Array.from({ length: 5000 }, (_, i) => 5000 - i);
    const t = performance.now();
    const rects = squarify(sizes, { x: 0, y: 0, w: 1600, h: 1000 });
    expect(performance.now() - t).toBeLessThan(50);
    expect(rects).toHaveLength(5000);
  });
});
