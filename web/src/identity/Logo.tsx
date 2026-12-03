// The Ballmark mark (DESIGN.md 2.1): a hollow rising candle and a higher, filled falling candle. The master is a
// geometric drawing on a 24-unit grid whose edges fall on whole pixels at 24 px. Monochrome by default
// (currentColor); the color version paints the rise positive and the fall negative and is meant for icons only.
import s from "./Logo.module.css";

interface MarkProps {
  size?: "md" | "lg" | "xl";
  color?: boolean;
  className?: string;
}

export function Mark({ size = "md", color = false, className }: MarkProps) {
  return (
    <svg className={[s.mark, s[size], color && s.color, className].filter(Boolean).join(" ")} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g className={s.rise}>
        <rect x="4" y="10" width="6" height="8" rx="1" fill="none" strokeWidth="2" />
        <path d="M7 6.5V9M7 19v2.5" fill="none" strokeWidth="2" strokeLinecap="round" />
      </g>
      <g className={s.fall}>
        <rect x="13" y="5" width="8" height="9" rx="2" />
        <path d="M17 2.5V5M17 14v3.5" fill="none" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** Mark and wordmark. The wordmark is text in the UI family, so it scales and stays sharp. */
export function Lockup({ className }: { className?: string }) {
  return (
    <span className={className ? `${s.lockup} ${className}` : s.lockup}>
      <Mark />
      <span className={s.word}>Ballmark</span>
    </span>
  );
}
