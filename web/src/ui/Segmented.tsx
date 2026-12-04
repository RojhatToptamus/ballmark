// Segmented control with radio-group semantics: one tab stop, arrow keys move the selection.
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import s from "./Segmented.module.css";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Selected segment takes the side's tint and text color. */
  tone?: "long" | "short";
  disabled?: boolean;
}

interface SegmentedProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  size?: "sm" | "md";
  /** "quiet": no track, words in the quietest gray, the selected one ink on a light pill (chart ranges). "onFill":
   *  inside a filled field, whose fill is the track. */
  variant?: "track" | "quiet" | "onFill";
  block?: boolean;
  className?: string;
}

export function Segmented<T extends string>({ label, value, onChange, options, size = "md", variant = "track", block = false, className }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);

  const onKeyDown = (e: KeyboardEvent) => {
    const at = enabled.indexOf(options.findIndex((o) => o.value === value));
    let next: number | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = enabled[(at + 1) % enabled.length];
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={label} className={[s.group, s[size], variant === "quiet" && s.quiet, variant === "onFill" && s.onFill, block && s.block, className].filter(Boolean).join(" ")} onKeyDown={onKeyDown}>
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={o.disabled}
            data-tone={o.tone}
            className={s.option}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
