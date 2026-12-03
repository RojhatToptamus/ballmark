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
      {/* Focus goes to the panel, not its first control, so a definition's tooltip does not open by itself. */}
      <P.Content
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className={s.content}
        aria-label={label}
        tabIndex={-1}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {children}
      </P.Content>
    </P.Portal>
  );
}
