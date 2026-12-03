// A labelled numeric input with an inline suffix (a unit or a unit switch). Tabular figures, so digits do not shift.
import type { ReactNode, Ref } from "react";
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
  invalid?: boolean;
  describedBy?: string;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function AmountInput({ id, label, value, onChange, suffix, aside, size = "md", invalid = false, describedBy, placeholder = "0.00", inputRef }: AmountInputProps) {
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
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
          aria-describedby={describedBy}
        />
        {suffix}
      </div>
    </div>
  );
}
