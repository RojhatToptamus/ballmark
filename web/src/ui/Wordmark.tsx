import s from "./Wordmark.module.css";

/** "Ballmark" with the penalty spot: a solid brand-green circle at 0.55 × cap height, left of the name. */
export function Wordmark() {
  return (
    <span className={s.wordmark}>
      <span className={s.spot} aria-hidden="true" />
      Ballmark
    </span>
  );
}
