// Tooltips for definitions (DESIGN.md 9): ink surface with an arrow to the trigger, 300 ms delay, neighbors open at
// once. The trigger must be focusable.
import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";
import { Info } from "./icons";
import s from "./Tip.module.css";

export const TipProvider = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={300} skipDelayDuration={400}>
    {children}
  </T.Provider>
);

interface TipProps {
  content: ReactNode;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
}

/** Wraps a focusable element. */
export function Tip({ content, children, side = "top" }: TipProps) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={4} collisionPadding={12} className={s.content}>
          {content}
          <T.Arrow className={s.arrow} />
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

/** A term with a dotted underline that explains itself on hover and focus. */
export function Term({ children, definition }: { children: ReactNode; definition: ReactNode }) {
  return (
    <Tip content={definition}>
      <button type="button" className={s.term}>
        {children}
      </button>
    </Tip>
  );
}

/** An information button that carries a definition. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tip content={children}>
      <button type="button" className={s.info} aria-label={label}>
        <Info />
      </button>
    </Tip>
  );
}
