// Adds a market to the watchlist or removes it. A toggle button: aria-pressed carries the state.
import s from "./WatchStar.module.css";

export function WatchStar({ on, name, onToggle }: { on: boolean; name: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={s.star}
      aria-pressed={on}
      aria-label={on ? `Remove ${name} from the watchlist` : `Add ${name} to the watchlist`}
      title={on ? "In your watchlist" : "Add to watchlist"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M8 1.9l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.1 4.4 13l.7-4L2.2 6.2l4-.6z" />
      </svg>
    </button>
  );
}
