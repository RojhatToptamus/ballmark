// Badges exist for two things only: the market state and the cluster.
import type { ReactNode } from "react";
import type { Tone } from "../lib/market";
import s from "./Badge.module.css";

export function StateBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`${s.badge} ${s[tone]}`}>
      <span className={s.dot} aria-hidden="true" />
      {children}
    </span>
  );
}

export function ClusterBadge({ children }: { children: ReactNode }) {
  return <span className={`${s.badge} ${s.cluster}`}>{children}</span>;
}
