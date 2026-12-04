// A market's identity icon (DESIGN.md 2.3). Decorative next to the player's name, so it is hidden from screen readers
// unless `label` is given.
import { useId } from "react";
import { avatarSpec } from "./avatarSpec";
import s from "./Avatar.module.css";

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

interface AvatarProps {
  club: string | null;
  player: string;
  marketId: string;
  size?: AvatarSize;
  tieBreak?: number;
  label?: string;
}

/** The pattern drawn over the kit color, in a 40-unit square clipped to a circle. */
const SHAPES = {
  plain: "",
  stripes: "M6.5 0h5v40h-5zM17.5 0h5v40h-5zM28.5 0h5v40h-5z",
  hoops: "M0 6.5h40v5H0zM0 17.5h40v5H0zM0 28.5h40v5H0z",
  halves: "M20 0h20v40H20z",
  sash: "M0 29L29 0h11v11L11 40H0z",
  quarters: "M20 0h20v20H20zM0 20h20v20H0z",
} as const;

export function Avatar({ club, player, marketId, size = "sm", tieBreak, label }: AvatarProps) {
  const spec = avatarSpec({ club, player, marketId, tieBreak });
  const clip = useId();
  const text = size === "xs" || size === "sm" ? spec.initial : spec.initials;
  return (
    <svg
      className={`${s.avatar} ${s[size]}`}
      viewBox="0 0 40 40"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      data-kit={spec.kit}
      data-pattern={spec.pattern}
    >
      <clipPath id={clip}>
        <circle cx="20" cy="20" r="20" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="40" style={{ fill: `var(--kit-${spec.kit})` }} />
        {SHAPES[spec.pattern] && <path d={SHAPES[spec.pattern]} style={{ fill: `var(--kit-${spec.kit}-alt)` }} />}
      </g>
      <circle className={s.ring} cx="20" cy="20" r="19.5" />
      <text className={s.initials} x="20" y="20" dy="0.36em" textAnchor="middle" fontSize={text.length > 1 ? 15 : 18}>
        {text}
      </text>
    </svg>
  );
}

/**
 * A wallet's badge: a kit color and pattern picked from the address, so the same wallet always looks the same. It
 * identifies, it does not describe; decorative, the address is always written next to it.
 */
export function AddressBadge({ address, size = "sm" }: { address: string; size?: AvatarSize }) {
  const clip = useId();
  let h = 0;
  for (const ch of address) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const kit = (h % 9) + 1;
  const pattern = (["sash", "halves", "quarters", "stripes", "hoops"] as const)[(h >>> 8) % 5];
  return (
    <svg className={`${s.avatar} ${s[size]}`} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <clipPath id={clip}>
        <circle cx="20" cy="20" r="20" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="40" style={{ fill: `var(--kit-${kit})` }} />
        <path d={SHAPES[pattern]} style={{ fill: `var(--kit-${kit}-alt)` }} />
      </g>
      <circle className={s.ring} cx="20" cy="20" r="19.5" />
    </svg>
  );
}
