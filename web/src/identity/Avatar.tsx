// A player's icon (DESIGN.md 2.3): a ball panel and its seams cut out of a disc in the player's color, like the
// Ballmark mark. The cut-outs are transparent, so the surface behind shows through and the icon reads on any surface.
// Decorative next to the player's name, so it is hidden from screen readers unless `label` is given.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { useId } from "react";
import { useMarkets } from "../markets/useMarkets";
import { type AvatarSpec, avatarSpec, facetPaths, marketIcons, SEAM_WIDTH } from "./avatarSpec";
import s from "./Avatar.module.css";

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

interface AvatarProps {
  /** The market's slug. The icon is assigned over the list of markets, so that no two markets look alike. */
  marketId: string;
  size?: AvatarSize;
  label?: string;
}

/** A disc with the panel cut out; without a spec, a plain disc in the skeleton's fill until the icon is known. */
function Facets({ spec, size, label }: { spec: AvatarSpec | null; size: AvatarSize; label?: string }) {
  const mask = useId();
  const paths = spec && facetPaths(spec);
  return (
    <svg
      className={`${s.avatar} ${s[size]}`}
      viewBox="0 0 40 40"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      data-color={spec?.color}
      data-sides={spec?.sides}
    >
      {paths && (
        <mask id={mask}>
          <rect width="40" height="40" fill="white" />
          <path d={paths.seams} stroke="black" strokeWidth={SEAM_WIDTH} />
          <path d={paths.panel} fill="black" stroke="black" strokeWidth="1.6" strokeLinejoin="round" />
        </mask>
      )}
      <circle cx="20" cy="20" r="20" mask={paths ? `url(#${mask})` : undefined} className={spec ? undefined : s.pending} style={spec ? { fill: `var(--player-${spec.color})` } : undefined} />
    </svg>
  );
}

/** The icons of the current market list, computed once per answer of GET /markets. */
const assigned = new WeakMap<MarketSummary[], Map<string, AvatarSpec>>();
function iconsOf(markets: MarketSummary[]): Map<string, AvatarSpec> {
  let icons = assigned.get(markets);
  if (!icons) assigned.set(markets, (icons = marketIcons(markets.map((m) => ({ slug: m.slug, name: m.player.name })))));
  return icons;
}

export function Avatar({ marketId, size = "sm", label }: AvatarProps) {
  const markets = useMarkets().data;
  return <Facets spec={markets ? (iconsOf(markets).get(marketId) ?? null) : null} size={size} label={label} />;
}

/**
 * A wallet's badge, in the same style as the player icons: the address decides the color and the panel, so the same
 * wallet always looks the same. It identifies, it does not describe; decorative, the address is always written next
 * to it.
 */
export function AddressBadge({ address, size = "sm" }: { address: string; size?: AvatarSize }) {
  return <Facets spec={avatarSpec({ player: address, marketId: address })} size={size} />;
}
