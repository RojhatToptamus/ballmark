// The Ballmark mark (DESIGN.md 2.1): a ball. Two triangles on one diagonal, a rise and a higher fall, cut out of a
// disc in the brand tangerine. Chosen on 4 December 2026 from three options (results/design/brand, local). The cut-outs
// are transparent, so the mark sits on any surface; their corners are rounded so they hold at 16 px. The favicon is
// the same drawing (public/favicon.svg).
import { useId } from "react";
import s from "./Logo.module.css";

interface MarkProps {
  size?: "md" | "lg" | "xl";
  className?: string;
}

export function Mark({ size = "md", className }: MarkProps) {
  const mask = useId();
  return (
    <svg className={[s.mark, s[size], className].filter(Boolean).join(" ")} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <mask id={mask}>
        <rect width="24" height="24" fill="white" />
        <path d="M4.9 17.1h7.4L8.6 9.7zM11.7 6.9h7.4l-3.7 7.4z" fill="black" stroke="black" strokeWidth="1.2" strokeLinejoin="round" />
      </mask>
      <circle className={s.disc} cx="12" cy="12" r="12" mask={`url(#${mask})`} />
    </svg>
  );
}

/**
 * Mark and wordmark. The wordmark is text in the UI family, so it scales and stays sharp. With `collapse`, the
 * narrowest phones (below 360 px) show the mark alone.
 */
export function Lockup({ className, collapse = false }: { className?: string; collapse?: boolean }) {
  return (
    <span className={[s.lockup, collapse && s.collapse, className].filter(Boolean).join(" ")}>
      <Mark />
      <span className={s.word}>Ballmark</span>
    </span>
  );
}
