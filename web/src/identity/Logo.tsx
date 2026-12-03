// The Ballmark mark (DESIGN.md 2.1): two triangles on one diagonal, a rise and a higher fall. Chosen on 3 December 2026
// from six directions (results/design/logo, local). Monochrome by default (currentColor); the color version paints the
// rise positive and the fall negative and is meant for icons only, never next to live prices.
import s from "./Logo.module.css";

interface MarkProps {
  size?: "md" | "lg" | "xl";
  color?: boolean;
  className?: string;
}

export function Mark({ size = "md", color = false, className }: MarkProps) {
  return (
    <svg className={[s.mark, s[size], color && s.color, className].filter(Boolean).join(" ")} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path className={s.rise} d="M3 21h12L9 9z" />
      <path className={s.fall} d="M9 3h12l-6 12z" />
    </svg>
  );
}

/**
 * Mark and wordmark. The wordmark is text in the UI family, so it scales and stays sharp. With `collapse`, phones show
 * the mark alone, so the navbar fits at 320 px with the network name, an alert and the wallet.
 */
export function Lockup({ className, collapse = false }: { className?: string; collapse?: boolean }) {
  return (
    <span className={[s.lockup, collapse && s.collapse, className].filter(Boolean).join(" ")}>
      <Mark />
      <span className={s.word}>Ballmark</span>
    </span>
  );
}
