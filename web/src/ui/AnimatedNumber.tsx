// A live value whose changed digits roll (DESIGN.md 8): up when the value rises, down when it falls, about 300 ms,
// ease-out. Unchanged characters stay still, the width never changes (tabular figures, same length), and the small
// triangle shows the direction for 800 ms in the up or down color; the digits keep the text color. The first render and a remount (page or market change) do not animate. A new value
// during a roll goes straight to it. Screen readers get the final value only: the visible digits are aria-hidden and
// drawn as generated content (data attributes), so the element's text is the formatted value exactly once, for
// screen readers, copying and tests alike. With reduced motion the value changes without moving.
import { useLayoutEffect, useRef, useState } from "react";
import { rollSegments } from "./rolling";
import s from "./AnimatedNumber.module.css";

interface Props {
  /** The formatted value, exactly as it should read. */
  text: string;
  /** The numeric value, for the direction of a change. */
  value: bigint | number;
  /** Reserve a slot for the up or down triangle shown with a change. */
  indicator?: boolean;
  /** Show the value without rolling, in the same box: for a value that follows the pointer (the chart's crosshair). */
  still?: boolean;
  className?: string;
}

/** How long the triangle shows after a change (DESIGN.md 0.7: 800 ms). */
const HOLD_MS = 800;

export function AnimatedNumber({ text, value, indicator = false, still = false, className }: Props) {
  const prev = useRef<{ text: string; value: bigint | number } | null>(null);
  const [roll, setRoll] = useState<{ from: string | null; dir: "up" | "down" | null; n: number }>({ from: null, dir: null, n: 0 });

  // Before paint, so the new digits never flash before their roll starts.
  useLayoutEffect(() => {
    const p = prev.current;
    prev.current = { text, value };
    if (!p || p.text === text || still) return;
    const dir = value > p.value ? "up" : value < p.value ? "down" : null;
    setRoll((r) => ({ from: p.text, dir, n: r.n + 1 }));
    const t = setTimeout(() => setRoll((r) => ({ ...r, dir: null, from: null })), HOLD_MS);
    return () => clearTimeout(t);
  }, [text, value, still]);

  const segments = rollSegments(roll.from, text);
  return (
    <span className={[s.number, className].filter(Boolean).join(" ")} data-dir={roll.dir ?? undefined}>
      <span className="visually-hidden">{text}</span>
      <span className={s.digits} aria-hidden="true" key={roll.n}>
        {segments.map((seg, i) =>
          seg.from === null || roll.dir === null ? (
            <span key={i} className={s.char} data-c={seg.char} />
          ) : (
            // Rise: the old digit above leaves upward. Fall: the old digit below leaves downward.
            <span key={i} className={s.cell}>
              <span className={s.reel} data-dir={roll.dir} data-top={roll.dir === "up" ? seg.from : seg.char} data-bottom={roll.dir === "up" ? seg.char : seg.from} />
            </span>
          ),
        )}
      </span>
      {indicator && (
        <svg className={s.triangle} viewBox="0 0 8 8" aria-hidden="true" focusable="false">
          <path d={roll.dir === "down" ? "M0 2h8L4 7z" : "M0 6h8L4 1z"} />
        </svg>
      )}
    </span>
  );
}
