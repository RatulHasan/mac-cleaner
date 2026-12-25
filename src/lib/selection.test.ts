import { describe, expect, it } from "vitest";
import { add, covered, toggle } from "./selection";

describe("selection", () => {
  it("never holds a folder and its contents together", () => {
    let s = add([], "/u/me/Movies/a.mov");
    s = add(s, "/u/me/Movies/b.mov");
    expect(s).toHaveLength(2);
    s = add(s, "/u/me/Movies");
    expect(s).toEqual(["/u/me/Movies"]);
    s = add(s, "/u/me/Movies/a.mov");
    expect(s).toEqual(["/u/me/Movies/a.mov"]);
  });

  it("does not confuse names that share a prefix", () => {
    const s = add(["/u/me/Movies"], "/u/me/Movies 2");
    expect(s).toEqual(["/u/me/Movies", "/u/me/Movies 2"]);
  });

  it("toggles and reports cover", () => {
    expect(toggle(["/a"], "/a")).toEqual([]);
    expect(covered(["/a"], "/a/b/c")).toBe(true);
    expect(covered(["/a"], "/ab")).toBe(false);
  });
});
