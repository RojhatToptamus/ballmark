import type { ComponentPropsWithRef } from "react";
import s from "./TextButton.module.css";

/** A button that reads as a link: for actions inside running text (open the risk disclosure, the credits). */
export function TextButton({ className, type = "button", ...rest }: ComponentPropsWithRef<"button">) {
  return <button type={type} className={className ? `${s.button} ${className}` : s.button} {...rest} />;
}
