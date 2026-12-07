// The one dropdown of the app (DESIGN.md 9): a trigger shaped like our buttons, as wide as its widest option, with a
// chevron that turns when open, a panel of radio items with a check on the selected one. Radix gives arrow keys,
// Enter, Escape and typing to jump. On phones it opens as a bottom sheet: focus starts on the selected option, and the
// arrows, Home and End move between options.
import * as M from "@radix-ui/react-dropdown-menu";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Dialog } from "./Dialog";
import { Check, ChevronDown } from "./icons";
import s from "./Dropdown.module.css";

export interface DropdownOption<T extends string> { value: T; label: ReactNode; text?: string }

interface DropdownProps<T extends string> {
  /** Accessible name of the control and the sheet's title. */
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Text before the selected label on the trigger, for example "Sort:". */
  prefix?: string;
  size?: "sm" | "md";
  variant?: "secondary" | "ghost";
  align?: "start" | "end";
}

export function Dropdown<T extends string>({ label, value, options, onChange, prefix, size = "sm", variant = "secondary", align = "end" }: DropdownProps<T>) {
  const phone = useMediaQuery("(width < 48rem)");
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  const selected = useRef<HTMLButtonElement | null>(null);
  const trigger = (
    <button type="button" className={`${s.trigger} ${s[size]} ${s[variant]}`} aria-label={`${label}: ${current?.text ?? String(current?.value ?? "")}`} data-state={open ? "open" : "closed"} {...(phone ? { onClick: () => setOpen(true), "aria-haspopup": "dialog" as const, "aria-expanded": open } : {})}>
      {prefix && <span className={s.prefix}>{prefix}</span>}
      {/* Every label sits in the same cell and only the selected one shows, so the trigger keeps the width of the
          widest option and nothing beside it moves when the selection changes. */}
      <span className={s.value}>
        {options.map((o) => (
          <span key={o.value} className={s.option} data-selected={o.value === value || undefined}>
            {o.label}
          </span>
        ))}
      </span>
      <ChevronDown className={s.chevron} />
    </button>
  );
  if (phone)
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={setOpen} title={label} initialFocus={selected}>
          <ul className={s.sheet} role="listbox" aria-label={label} onKeyDown={moveFocus}>
            {options.map((o) => (
              <li key={o.value} role="presentation">
                <button
                  ref={o.value === value ? selected : undefined}
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  className={s.sheetItem}
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                >
                  <span className={s.label}>{o.label}</span>
                  {o.value === value && <Check className={s.check} />}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      </>
    );
  return (
    <M.Root open={open} onOpenChange={setOpen}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align={align} sideOffset={6} collisionPadding={12} className={s.panel} aria-label={label}>
          <M.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
            {options.map((o) => (
              <M.RadioItem key={o.value} value={o.value} className={s.item} textValue={o.text}>
                <span className={s.label}>{o.label}</span>
                <M.ItemIndicator className={s.check}>
                  <Check />
                </M.ItemIndicator>
              </M.RadioItem>
            ))}
          </M.RadioGroup>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** Arrow keys, Home and End move focus between the options of the phone sheet. */
function moveFocus(e: KeyboardEvent<HTMLUListElement>) {
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=option]")];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
  if (next === null) return;
  e.preventDefault();
  items[(next + items.length) % items.length]?.focus();
}
