// Dialog: centered on wide screens, a bottom sheet below 768 px. Esc closes it and focus returns to the trigger.
import * as D from "@radix-ui/react-dialog";
import { type ReactNode, type RefObject, useRef } from "react";
import { Close } from "./icons";
import s from "./Dialog.module.css";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** One sentence under the title; also the dialog's accessible description. */
  description?: ReactNode;
  children: ReactNode;
  width?: "narrow" | "wide";
  /** The element that receives focus when the dialog opens. Default: the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>;
}

export function Dialog({ open, onOpenChange, title, description, children, width = "narrow", initialFocus }: DialogProps) {
  // These dialogs open from state, not from a Radix trigger, so Radix has no element to return focus to. The element
  // that had focus when the dialog opened gets it back on close.
  const opener = useRef<HTMLElement | null>(null);
  if (open && opener.current === null && typeof document !== "undefined") opener.current = document.activeElement as HTMLElement | null;
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={s.overlay} />
        <D.Content
          className={`${s.content} ${s[width]}`}
          {...(description ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={(e) => {
            if (!initialFocus?.current) return;
            e.preventDefault();
            initialFocus.current.focus();
          }}
          onCloseAutoFocus={(e) => {
            const target = opener.current;
            opener.current = null;
            if (target && target.isConnected && target !== document.body) {
              e.preventDefault();
              target.focus();
            }
          }}
        >
          <div className={s.grabber} aria-hidden="true" />
          <header className={s.header}>
            <D.Title className={s.title}>{title}</D.Title>
            <D.Close className={s.close} aria-label="Close">
              <Close />
            </D.Close>
          </header>
          {description && <D.Description className={s.description}>{description}</D.Description>}
          <div className={s.body}>{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
