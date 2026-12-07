// Deterministic player icon (DESIGN.md 2.3): one panel of a ball and its seams, cut out of a disc, in the way the
// Ballmark mark cuts its triangles out of a disc. No faces, photos, club logos or kits.
// The player's name decides the panel's turn and offset, and the color and number of sides it prefers. In a list of
// markets (marketIcons), each market takes its preferred color only while no market before it has that color, so up
// to five markets always differ in color, and up to fifteen differ in color or sides. A wallet badge has no list and
// keeps its preferred icon.

export const PLAYER_COLORS = 5;
export const SIDES = [4, 5, 6] as const;

export interface AvatarSpec {
  /** 1 to 5: the color token --player-N. */
  color: number;
  /** The panel: a regular polygon of 4, 5 or 6 sides. */
  sides: (typeof SIDES)[number];
  /** The panel's turn in degrees, within one step of its symmetry. */
  turn: number;
  /** The panel's offset from the disc's center, in 40-unit icon space. */
  dx: number;
  dy: number;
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

/** The hash behind an icon: the player's name, ignoring case and outer spaces; without a name, the market. */
const hashOf = (player: string, marketId: string) => {
  const name = player.trim().toLowerCase();
  return fnv1a(name ? name : `market:${marketId}`);
};

function build(h: number, color: number, sides: AvatarSpec["sides"]): AvatarSpec {
  return { color, sides, turn: ((h >>> 7) % 6) * (360 / sides / 6), dx: (((h >>> 11) % 3) - 1) * 2, dy: (((h >>> 13) % 3) - 1) * 2 };
}

/** The icon a name prefers on its own. The same inputs always give the same icon. */
export function avatarSpec(input: { player: string; marketId: string }): AvatarSpec {
  const h = hashOf(input.player, input.marketId);
  return build(h, (h % PLAYER_COLORS) + 1, SIDES[(h >>> 4) % SIDES.length]);
}

/** `values` from the one at `start` on, wrapping around. */
const from = <T>(values: readonly T[], start: T): T[] => values.map((_, k) => values[(values.indexOf(start) + k) % values.length]);

/**
 * The icons of a list of markets, in list order. A market takes the first free color from its preferred one on.
 * Once every color is taken, it takes the first color and sides pair that no market before it has. A market added
 * at the end of the list changes no icon before it.
 */
export function marketIcons(markets: readonly { slug: string; name: string }[]): Map<string, AvatarSpec> {
  const colors = Array.from({ length: PLAYER_COLORS }, (_, i) => i + 1);
  const icons = new Map<string, AvatarSpec>();
  const taken = (color: number, sides?: number) => [...icons.values()].some((x) => x.color === color && (sides === undefined || x.sides === sides));
  for (const m of markets) {
    const h = hashOf(m.name, m.slug);
    const pref = avatarSpec({ player: m.name, marketId: m.slug });
    const order = from(colors, pref.color);
    const color = order.find((c) => !taken(c));
    const pair = color !== undefined ? ([color, pref.sides] as const) : from(SIDES, pref.sides).flatMap((sd) => order.map((c) => [c, sd] as const)).find(([c, sd]) => !taken(c, sd));
    const [c, sd] = pair ?? [pref.color, pref.sides];
    icons.set(m.slug, build(h, c, sd));
  }
  return icons;
}

/** Panel radius and seam width in the 40-unit icon space: large enough to read at 20 px. */
const PANEL_R = 10;
export const SEAM_WIDTH = 3;

/** The panel and its seams as SVG paths in a 40-unit square. The seams run from each corner past the disc's edge. */
export function facetPaths(spec: Pick<AvatarSpec, "sides" | "turn" | "dx" | "dy">): { panel: string; seams: string } {
  const cx = 20 + spec.dx, cy = 20 + spec.dy;
  const corners = Array.from({ length: spec.sides }, (_, i) => {
    const a = (((i * 360) / spec.sides + spec.turn - 90) * Math.PI) / 180;
    return [Math.cos(a), Math.sin(a)] as const;
  });
  const f = (v: number) => v.toFixed(2);
  const panel = `M${corners.map(([x, y]) => `${f(cx + PANEL_R * x)} ${f(cy + PANEL_R * y)}`).join("L")}Z`;
  const seams = corners.map(([x, y]) => `M${f(cx + PANEL_R * x)} ${f(cy + PANEL_R * y)}L${f(cx + 30 * x)} ${f(cy + 30 * y)}`).join("");
  return { panel, seams };
}
