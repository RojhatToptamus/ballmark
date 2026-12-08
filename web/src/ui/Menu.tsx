// Dropdown menu (Radix): keyboard navigation, Esc closes, focus returns to the trigger.
import * as M from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ReactNode } from "react";
import { Check } from "./icons";
import s from "./Menu.module.css";

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({ children, align = "end", className }: { children: ReactNode; align?: "start" | "end"; className?: string }) {
  return (
    <M.Portal>
      <M.Content align={align} sideOffset={6} collisionPadding={12} className={className ? `${s.content} ${className}` : s.content}>
        {children}
      </M.Content>
    </M.Portal>
  );
}

export function MenuItem({ className, danger = false, ...p }: ComponentProps<typeof M.Item> & { danger?: boolean }) {
  return <M.Item className={[s.item, danger && s.danger, className].filter(Boolean).join(" ")} {...p} />;
}

export const MenuRadioGroup = M.RadioGroup;

export function MenuRadioItem({ children, ...p }: ComponentProps<typeof M.RadioItem>) {
  return (
    <M.RadioItem className={s.item} {...p}>
      {children}
      <M.ItemIndicator className={s.indicator}>
        <Check />
      </M.ItemIndicator>
    </M.RadioItem>
  );
}

/**
 * An on/off setting. A switch at the end of the row shows the state in both positions, so "off" does not look like an
 * action. Selecting it keeps the menu open, so the new state stays visible.
 */
export function MenuCheckboxItem({ children, onSelect, ...p }: ComponentProps<typeof M.CheckboxItem>) {
  return (
    <M.CheckboxItem
      className={s.item}
      onSelect={(e) => {
        e.preventDefault();
        onSelect?.(e);
      }}
      {...p}
    >
      {children}
      <span className={s.switch} aria-hidden="true">
        <span className={s.thumb} />
      </span>
    </M.CheckboxItem>
  );
}

export const MenuSeparator = () => <M.Separator className={s.separator} />;

export const MenuLabel = ({ children }: { children: ReactNode }) => <M.Label className={s.label}>{children}</M.Label>;
