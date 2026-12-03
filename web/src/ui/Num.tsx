import s from "./Num.module.css";

/**
 * A number with tabular digits and proportional punctuation. Tabular digits keep columns aligned and values
 * from jittering as they change; Schibsted Grotesk's tabular feature would also make periods, commas and colons
 * as wide as a digit, which opens gaps inside "€5.00m". Right-aligned decimals still line up because every
 * row has the same punctuation to the right of the decimal point.
 */
export function Num({ children, className }: { children: string; className?: string }) {
  const parts = children.split(/([.,:])/);
  return (
    <span className={className ? `${s.num} ${className}` : s.num}>
      {parts.map((p, i) => (i % 2 ? <span key={i} className={s.punct}>{p}</span> : p))}
    </span>
  );
}
