import { describe, expect, it } from "vitest";
import { avatarSpec, facetPaths, fnv1a, marketIcons, PLAYER_COLORS, SIDES } from "./avatarSpec";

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
    expect(colors.size).toBe(PLAYER_COLORS);
  });

  it("falls back to the market id without a name", () => {
    expect(avatarSpec({ player: " ", marketId: "1" })).toEqual(avatarSpec({ player: "", marketId: "1" }));
    const many = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(avatarSpec({ player: "", marketId: String(i) }))));
    expect(many.size).toBeGreaterThan(10);
  });

  it("gives the markets of a list different colors, even when their names prefer the same one", () => {
    // the deployment's markets: four of these five names prefer the same color on their own
    const live = ["Tomas Quillfeather", "Emil Larkspire", "Oskar Brindlemoor", "Dario Sundquill", "Felix Wrenhallow"].map((name, i) => ({ slug: String(i), name }));
    const preferred = live.map((m) => avatarSpec({ player: m.name, marketId: m.slug }).color);
    expect(new Set(preferred).size).toBeLessThan(live.length);
    const icons = marketIcons(live);
    expect(new Set([...icons.values()].map((x) => x.color)).size).toBe(live.length);
  });

  it("keeps each market's own color when it is free, and the icons before a market added at the end", () => {
    const list = NAMES.slice(0, 4).map((name) => ({ slug: name, name }));
    const first = marketIcons(list).get(list[0].slug)!;
    expect(first).toEqual(avatarSpec({ player: list[0].name, marketId: list[0].slug }));
    const before = marketIcons(list), after = marketIcons([...list, { slug: "new", name: "Nils Ambery" }]);
    for (const m of list) expect(after.get(m.slug)).toEqual(before.get(m.slug));
  });

  it("gives up to fifteen markets different color and sides pairs, also for names that are the same", () => {
    const list = Array.from({ length: PLAYER_COLORS * SIDES.length }, (_, i) => ({ slug: `m${i}`, name: i % 2 ? "Same Name" : NAMES[i % NAMES.length] }));
    const icons = [...marketIcons(list).values()];
    expect(new Set(icons.map((x) => `${x.color}/${x.sides}`)).size).toBe(list.length);
    for (const x of icons) expect(x.turn).toBeLessThan(360 / x.sides);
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
