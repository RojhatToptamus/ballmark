// Deterministic market avatar (DESIGN.md 2.3): a football-kit pattern in one of nine kit colors, chosen from the club
// name, with the player's initials. No club logos and no photos. The same inputs always give the same avatar.

export const KIT_COUNT = 9;
export const PATTERNS = ["plain", "stripes", "hoops", "halves", "sash", "quarters"] as const;
export type Pattern = (typeof PATTERNS)[number];

export interface AvatarSpec {
  /** 1 to 9: the kit color tokens --kit-N and --kit-N-alt. */
  kit: number;
  pattern: Pattern;
  /** Two letters for 28 px and larger avatars. */
  initials: string;
  /** One letter for smaller avatars: the first letter of the last name. */
  initial: string;
}

/** FNV-1a, 32 bit, over the UTF-8 bytes of the text. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const letter = (word: string | undefined) => (word ? Array.from(word)[0].toLocaleUpperCase("en") : "");

/**
 * The club decides kit color and pattern, so players of one club share a kit. Without a club the market id does.
 * `tieBreak` shifts the pattern when two markets in one list would otherwise look the same.
 */
export function avatarSpec(input: { club: string | null; player: string; marketId: string; tieBreak?: number }): AvatarSpec {
  const club = input.club?.trim().toLowerCase();
  const h = fnv1a(club ? club : `market:${input.marketId}`);
  const words = input.player.trim().split(/\s+/).filter(Boolean);
  const first = letter(words[0]), last = letter(words.at(-1));
  return {
    kit: (h % KIT_COUNT) + 1,
    pattern: PATTERNS[((h >>> 8) + (input.tieBreak ?? 0)) % PATTERNS.length],
    initials: words.length > 1 ? first + last : first,
    initial: last || first,
  };
}
