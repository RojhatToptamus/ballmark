// Deterministic player icon (DESIGN.md 2.3): one panel of a ball and its seams, cut out of a disc, in the way the
// Ballmark mark cuts its triangles out of a disc. The player's name decides the color (one of six player colors),
// the panel's number of sides, its turn and a small offset, so each player keeps one recognizable icon. No faces,
// photos, club logos or kits. The same inputs always give the same icon.

export const PLAYER_COLORS = 6;
export const SIDES = [4, 5, 6] as const;

export interface AvatarSpec {
  /** 1 to 6: the color token --player-N. */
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

/**
 * The player's name decides the icon, ignoring case and outer spaces. Without a name the market id does.
 * `tieBreak` moves the color when two markets in one list would otherwise look the same.
 */
export function avatarSpec(input: { player: string; marketId: string; tieBreak?: number }): AvatarSpec {
  const name = input.player.trim().toLowerCase();
  const h = fnv1a(name ? name : `market:${input.marketId}`);
  const sides = SIDES[(h >>> 4) % SIDES.length];
  return {
    color: ((h + (input.tieBreak ?? 0)) % PLAYER_COLORS) + 1,
    sides,
    turn: ((h >>> 7) % 6) * (360 / sides / 6),
    dx: (((h >>> 11) % 3) - 1) * 2,
    dy: (((h >>> 13) % 3) - 1) * 2,
  };
}

/** Panel radius and seam width in the 40-unit icon space: large enough to read at 20 px. */
const PANEL_R = 10;
export const SEAM_WIDTH = 3;

/** The panel and its seams as SVG paths in a 40-unit square. The seams run from each corner past the disc's edge. */
export function facetPaths(spec: AvatarSpec): { panel: string; seams: string } {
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
