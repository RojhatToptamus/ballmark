import type { ComponentPropsWithRef } from "react";
import s from "./TextButton.module.css";

/** A button that reads as a link: for actions inside running text (open the risk disclosure, the credits). */
export function TextButton({ className, type = "button", quiet = false, ...rest }: ComponentPropsWithRef<"button"> & { quiet?: boolean }) {
  return <button type={type} className={[s.button, quiet && s.quiet, className].filter(Boolean).join(" ")} {...rest} />;
}
