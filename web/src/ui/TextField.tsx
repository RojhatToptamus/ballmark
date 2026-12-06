// A labelled text field (DESIGN.md 0.6, 0.10): label, field, and one line under it that holds the help text or, after
// a submit, the error in its place. Gaps are fixed: 8 px from the label to the field and from the field to the line.
// The field is a filled box with an optional prefix (a currency sign) and an optional end slot (a unit or a button).
import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import s from "./TextField.module.css";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "prefix"> {
  id: string;
  label: ReactNode;
  /** The line under the field when there is no error. Every field has one, so the form keeps one rhythm. */
  help?: ReactNode;
  error?: string | null;
  prefix?: ReactNode;
  end?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  /** Replaces the input, for a value that is shown instead of typed (a chosen file). */
  display?: ReactNode;
}

export function TextField({ id, label, help, error, prefix, end, inputRef, display, className, ...input }: TextFieldProps) {
  const lineId = `${id}-line`;
  return (
    <div className={s.field}>
      <label htmlFor={display ? undefined : id} className={s.label}>
        {label}
      </label>
      <div className={s.box} data-invalid={!!error || undefined}>
        {prefix && <span className={s.prefix} aria-hidden="true">{prefix}</span>}
        {display ? (
          <span id={id} className={s.display}>{display}</span>
        ) : (
          <input
            ref={inputRef}
            id={id}
            className={[s.input, className].filter(Boolean).join(" ")}
            aria-invalid={!!error || undefined}
            aria-describedby={help || error ? lineId : undefined}
            {...input}
          />
        )}
        {end}
      </div>
      {(help || error) && (
        <p id={lineId} className={error ? s.error : s.help}>
          {error || help}
        </p>
      )}
    </div>
  );
}
