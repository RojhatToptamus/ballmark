// Popover (Radix): non-modal panel anchored to a trigger, scaling from it. Esc closes it and focus returns.
import * as P from "@radix-ui/react-popover";
import type { ReactNode } from "react";
import s from "./Popover.module.css";

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;

export function PopoverContent({ children, align = "end", label }: { children: ReactNode; align?: "start" | "center" | "end"; label: string }) {
  return (
    <P.Portal>
      <P.Content align={align} sideOffset={6} collisionPadding={12} className={s.content} aria-label={label}>
        {children}
      </P.Content>
    </P.Portal>
  );
}
