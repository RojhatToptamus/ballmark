// Tags exist for the market state, the order type and a proposal's status (DESIGN.md 9). A tag is a word, never a dot.
import type { ReactNode } from "react";
import s from "./Tag.module.css";

export type TagTone = "neutral" | "positive" | "negative" | "warning" | "accent";

export function Tag({ tone = "neutral", children }: { tone?: TagTone; children: ReactNode }) {
  return <span className={`${s.tag} ${s[tone]}`}>{children}</span>;
}
