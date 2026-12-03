import { describe, expect, it } from "vitest";
import { avatarSpec, fnv1a, KIT_COUNT, PATTERNS } from "./avatarSpec";

describe("market avatar", () => {
  it("hashes with FNV-1a", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
  });

  it("is deterministic and depends on the club, not on case or spacing", () => {
    const a = avatarSpec({ club: "Saltmarsh Albion FC", player: "Tomas Quillfeather", marketId: "1" });
    expect(avatarSpec({ club: "  saltmarsh albion fc ", player: "Tomas Quillfeather", marketId: "7" })).toEqual(a);
    expect(a.kit).toBeGreaterThanOrEqual(1);
    expect(a.kit).toBeLessThanOrEqual(KIT_COUNT);
    expect(PATTERNS).toContain(a.pattern);
  });

  it("uses the first and last name for the initials", () => {
    expect(avatarSpec({ club: "X", player: "Tomas de la Quillfeather", marketId: "1" })).toMatchObject({ initials: "TQ", initial: "Q" });
    expect(avatarSpec({ club: "X", player: "Pelé", marketId: "1" })).toMatchObject({ initials: "P", initial: "P" });
    expect(avatarSpec({ club: "X", player: "émile ørsted", marketId: "1" })).toMatchObject({ initials: "ÉØ" });
  });

  it("falls back to the market id without a club", () => {
    const one = avatarSpec({ club: null, player: "A B", marketId: "1" }), two = avatarSpec({ club: "", player: "A B", marketId: "1" });
    expect(two).toEqual(one);
    const many = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(avatarSpec({ club: null, player: "A B", marketId: String(i) }))));
    expect(many.size).toBeGreaterThan(10);
  });

  it("shifts the pattern with a tie break", () => {
    const a = avatarSpec({ club: "Y", player: "A B", marketId: "1" }), b = avatarSpec({ club: "Y", player: "A B", marketId: "2", tieBreak: 1 });
    expect(b.kit).toBe(a.kit);
    expect(b.pattern).not.toBe(a.pattern);
  });
});
