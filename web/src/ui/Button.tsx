import type { ComponentPropsWithRef } from "react";
import s from "./Button.module.css";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "long" | "short" | "longTint" | "shortTint" | "danger";

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  /** Shows a spinner before the label and keeps the button's width. */
  loading?: boolean;
  block?: boolean;
  /** Square button with only an icon; it needs an aria-label. */
  icon?: boolean;
}

export function Button({ variant = "secondary", size = "md", loading = false, block = false, icon = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  const cls = [s.button, s[variant], s[size], block && s.block, icon && s.icon, loading && s.loading, className].filter(Boolean).join(" ");
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <span className={s.spinner} aria-hidden="true" />}
      {icon ? children : <span className={s.label}>{children}</span>}
    </button>
  );
}
