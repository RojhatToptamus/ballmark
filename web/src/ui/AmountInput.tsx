// A labelled numeric input with an inline suffix (a unit or a unit switch). Tabular figures, so digits do not shift.
// Only digits and one decimal point can be typed or pasted (lib/decimalInput.ts). Focus is a lighter fill and the
// caret, never a ring; an error is a red edge inside the field and a short message under it (DESIGN.md 8.1).
import type { ReactNode, Ref } from "react";
import { decimalHandlers } from "../lib/decimalInput";
import s from "./AmountInput.module.css";

interface AmountInputProps {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  /** Right side of the field: a unit, a unit switch, a Max button. */
  suffix?: ReactNode;
  /** Text on the label row, right-aligned: for example the available amount. */
  aside?: ReactNode;
  size?: "md" | "lg";
  /** The field is invalid without a message of its own (the owner shows the reason elsewhere). */
  invalid?: boolean;
  /**
   * The line under the field: `error` in the negative color when set, else `note` in the muted color. The line keeps
   * its height while empty, so a message appears without moving anything. Without both, there is no line.
   */
  error?: string | null;
  note?: ReactNode;
  describedBy?: string;
  /** Announce the line under the field when it changes (dialogs; the ticket's line changes with every key). */
  live?: boolean;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function AmountInput({ id, label, value, onChange, suffix, aside, size = "md", invalid = false, error, note, describedBy, live = false, placeholder = "0.00", inputRef }: AmountInputProps) {
  const line = error !== undefined || note !== undefined;
  const lineId = `${id}-line`;
  return (
    <div className={s.field}>
      <div className={s.labelRow}>
        <label htmlFor={id} className={s.label}>
          {label}
        </label>
        {aside && <span className={s.aside}>{aside}</span>}
      </div>
      <div className={s.wrap}>
        <input
          ref={inputRef}
          id={id}
          className={`${s.input} ${s[size]}`}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          {...decimalHandlers(value, onChange)}
          aria-invalid={invalid || !!error}
          aria-describedby={[line ? lineId : null, describedBy].filter(Boolean).join(" ") || undefined}
        />
        {suffix}
      </div>
      {line && (
        <p id={lineId} className={error ? s.error : s.note} aria-live={live ? "polite" : undefined}>
          {error || note || " "}
        </p>
      )}
    </div>
  );
}
