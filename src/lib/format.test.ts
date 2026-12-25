import { describe, expect, it } from "vitest";
import { ago, middle, parent, share, size, sizeText, tilde } from "./format";

describe("format", () => {
  it("shows sizes in decimal units", () => {
    expect(sizeText(0)).toBe("0 KB");
    expect(sizeText(512)).toBe("512 bytes");
    expect(sizeText(18_400_000_000)).toBe("18.4 GB");
    expect(sizeText(240_000_000_000)).toBe("240 GB");
    expect(sizeText(1_500_000)).toBe("1.5 MB");
    expect(sizeText(999_600_000)).toBe("1 GB");
    expect(size(84_000_000_000)).toEqual({ num: "84", unit: "GB" });
    expect(sizeText(2_040_000_000_000)).toBe("2.04 TB");
  });

  it("describes shares, ages and paths", () => {
    expect(share(1, 1000)).toBe("under 1%");
    expect(share(350, 1000)).toBe("35%");
    expect(ago(1000, 1000 * 1000 + 3 * 86400 * 1000)).toBe("3 days ago");
    expect(ago(0)).toBe("never");
    expect(tilde("/Users/me/Movies/a.mov", "/Users/me")).toBe("~/Movies/a.mov");
    expect(tilde("/Applications", "/Users/me")).toBe("/Applications");
    expect(parent("/Users/me")).toBe("/Users");
    expect(parent("/Users")).toBe("/");
    expect(middle("a-very-long-file-name.mov", 12)).toHaveLength(12);
  });
});
