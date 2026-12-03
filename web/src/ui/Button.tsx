import type { ComponentPropsWithRef } from "react";
import s from "./Button.module.css";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "long" | "short";

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  /** Shows a progress indicator and keeps the button's width. */
  loading?: boolean;
  block?: boolean;
}

export function Button({ variant = "secondary", size = "md", loading = false, block = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  const cls = [s.button, s[variant], s[size], block && s.block, loading && s.loading, className].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      <span className={s.label}>{children}</span>
      {loading && <span className={s.spinner} aria-hidden="true" />}
    </button>
  );
}
