// Text tabs (Radix Tabs for keyboard and ARIA) with a 2 px indicator that slides to the active tab. The indicator is a
// 1 px element moved and stretched with transform, so the tabs never re-layout.
import * as T from "@radix-ui/react-tabs";
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import s from "./Tabs.module.css";

const join = (...c: (string | undefined | false)[]) => c.filter(Boolean).join(" ");

export const Tabs = T.Root;

export function TabList({ className, children, ...p }: ComponentProps<typeof T.List>) {
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; w: number; ready: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => {
      const active = el.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!active) return setPos(null);
      setPos((prev) => ({ x: active.offsetLeft, w: active.offsetWidth, ready: prev !== null }));
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ["data-state"], childList: true, characterData: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, []);
  return (
    <T.List ref={list} className={join(s.list, className)} {...p}>
      {children}
      {pos && <span className={s.indicator} data-ready={pos.ready} style={{ transform: `translateX(${pos.x}px) scaleX(${pos.w})` }} aria-hidden="true" />}
    </T.List>
  );
}

export function Tab({ className, count, children, ...p }: ComponentProps<typeof T.Trigger> & { count?: ReactNode }) {
  return (
    <T.Trigger className={join(s.tab, className)} {...p}>
      {children}
      {count !== undefined && count !== null && <span className={s.count}>{count}</span>}
    </T.Trigger>
  );
}

export function TabPanel({ className, ...p }: ComponentProps<typeof T.Content>) {
  return <T.Content className={join(s.panel, className)} {...p} />;
}
