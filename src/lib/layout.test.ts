import { describe, expect, it } from "vitest";
import type { VNode } from "./api";
import { hit, isOpen, layout, neighbour } from "./layout";

const node = (n: string, s: number, c?: VNode[], t: VNode["t"] = c ? "d" : "f"): VNode => ({
  n,
  s,
  k: "other",
  t,
  c,
  i: 1,
  mt: 0,
});

const root = node("home", 100, [
  node("Movies", 60, [node("a.mov", 40), node("b.mov", 15), node("Others", 5, undefined, "o")]),
  node("Music", 30),
  node("notes.txt", 10),
]);

describe("layout", () => {
  const tiles = layout(root, "/u/me", { x: 0, y: 0, w: 800, h: 500 }, 2);

  it("nests children inside their folder and builds paths", () => {
    const movies = tiles.findIndex((t) => t.path === "/u/me/Movies");
    const a = tiles.find((t) => t.path === "/u/me/Movies/a.mov")!;
    expect(isOpen(tiles, movies)).toBe(true);
    expect(tiles[movies].header).toBeGreaterThan(0);
    expect(a.parent).toBe(movies);
    expect(a.x).toBeGreaterThanOrEqual(tiles[movies].x);
    expect(a.y).toBeGreaterThanOrEqual(tiles[movies].y + tiles[movies].header);
    // "Others" has no path of its own: it reports its folder.
    expect(tiles.find((t) => t.node.t === "o")!.path).toBe("/u/me/Movies");
  });

  it("shows one level unless asked for more", () => {
    const flat = layout(root, "/u/me", { x: 0, y: 0, w: 800, h: 500 });
    expect(flat.map((t) => t.node.n)).toEqual(["Movies", "Music", "notes.txt"]);
    expect(flat.every((t) => t.depth === 0 && t.header === 0)).toBe(true);
  });

  it("finds the deepest tile under the pointer", () => {
    const a = tiles.findIndex((t) => t.path === "/u/me/Movies/a.mov");
    const t = tiles[a];
    expect(hit(tiles, t.x + t.w / 2, t.y + t.h / 2)).toBe(a);
    expect(hit(tiles, -5, -5)).toBe(-1);
  });

  it("moves between tiles of the same depth with the arrow keys", () => {
    const movies = tiles.findIndex((t) => t.path === "/u/me/Movies");
    const right = neighbour(tiles, movies, "right");
    expect(right).toBeGreaterThan(-1);
    expect(tiles[right].depth).toBe(0);
    expect(neighbour(tiles, right, "left")).toBe(movies);
    expect(neighbour(tiles, movies, "left")).toBe(-1);
  });

  it("lays out 5,000 tiles in a few milliseconds", () => {
    const big = node(
      "big",
      0,
      Array.from({ length: 50 }, (_, i) =>
        node(`d${i}`, 100 * (50 - i), Array.from({ length: 100 }, (_, j) => node(`f${j}`, 50 - i))),
      ),
    );
    const t0 = performance.now();
    const out = layout(big, "/", { x: 0, y: 0, w: 1600, h: 1000 }, 2);
    expect(performance.now() - t0).toBeLessThan(40);
    expect(out.length).toBeGreaterThan(4000);
  });
});
