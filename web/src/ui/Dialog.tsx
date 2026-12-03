// Dialog: centered on wide screens, a bottom sheet below 768 px. Esc closes it and focus returns to the trigger.
import * as D from "@radix-ui/react-dialog";
import type { ReactNode, RefObject } from "react";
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
        >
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
