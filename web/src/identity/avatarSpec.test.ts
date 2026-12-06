import { describe, expect, it } from "vitest";
import { avatarSpec, facetPaths, fnv1a, PLAYER_COLORS, SIDES } from "./avatarSpec";

const NAMES = ["Tomas Quillfeather", "Ilka Varrow", "Dario Menthe", "Sefu Okonkwe", "Lior Abendroth", "Mateus Brindle", "Kasimir Odell", "Ren Takeshiro", "Joaquin Varela-Strom", "Ayo Lindqvist", "Pim Hartsook", "Elan Mercier-Holt"];

describe("player icon", () => {
  it("hashes with FNV-1a", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
  });

  it("is deterministic and depends on the player's name, not on case, spacing, the club or the market", () => {
    const a = avatarSpec({ player: "Tomas Quillfeather", marketId: "1" });
    expect(avatarSpec({ player: "  tomas quillfeather ", marketId: "7" })).toEqual(a);
    expect(a.color).toBeGreaterThanOrEqual(1);
    expect(a.color).toBeLessThanOrEqual(PLAYER_COLORS);
    expect(SIDES).toContain(a.sides);
    expect(Math.abs(a.dx)).toBeLessThanOrEqual(2);
    expect(Math.abs(a.dy)).toBeLessThanOrEqual(2);
  });

  it("gives different players different icons", () => {
    const specs = NAMES.map((player) => JSON.stringify(avatarSpec({ player, marketId: "1" })));
    expect(new Set(specs).size).toBe(NAMES.length);
    const colors = new Set(NAMES.map((player) => avatarSpec({ player, marketId: "1" }).color));
    expect(colors.size).toBeGreaterThanOrEqual(5);
  });

  it("falls back to the market id without a name", () => {
    expect(avatarSpec({ player: " ", marketId: "1" })).toEqual(avatarSpec({ player: "", marketId: "1" }));
    const many = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(avatarSpec({ player: "", marketId: String(i) }))));
    expect(many.size).toBeGreaterThan(10);
  });

  it("moves the color with a tie break and keeps the panel", () => {
    const a = avatarSpec({ player: "A B", marketId: "1" }), b = avatarSpec({ player: "A B", marketId: "1", tieBreak: 1 });
    expect(b.color).not.toBe(a.color);
    expect({ ...b, color: 0 }).toEqual({ ...a, color: 0 });
  });

  it("draws one closed panel with one seam per corner, inside the icon's space", () => {
    for (const player of NAMES) {
      const spec = avatarSpec({ player, marketId: "1" });
      const { panel, seams } = facetPaths(spec);
      expect(panel.match(/[ML]/g)).toHaveLength(spec.sides);
      expect(panel.endsWith("Z")).toBe(true);
      expect(seams.match(/M/g)).toHaveLength(spec.sides);
      // the panel's corners stay well inside the disc, so the panel is never cut by its edge
      const coords = [...panel.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      for (const [x, y] of coords) expect(Math.hypot(x - 20, y - 20)).toBeLessThan(15);
    }
  });
});
