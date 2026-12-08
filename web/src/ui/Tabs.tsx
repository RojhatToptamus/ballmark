// Text tabs (Radix Tabs for keyboard and ARIA) with a 2 px indicator that slides to the active tab. The indicator is
// an absolutely placed line with the active tab's own width, moved with transform; it is out of the flow, so the tabs
// never re-layout. It is not a 1 px line stretched with scaleX, which would stretch its rounded ends into a taper.
import * as T from "@radix-ui/react-tabs";
import { type ComponentProps, useLayoutEffect, useRef, useState } from "react";
import s from "./Tabs.module.css";

const join = (...c: (string | undefined | false)[]) => c.filter(Boolean).join(" ");

export const Tabs = T.Root;

export function TabList({ className, children, ...p }: ComponentProps<typeof T.List>) {
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; w: number; ready: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    // Every tab is observed as well as the list: a tab's width can change without the list's (the web font arriving,
    // a count appearing), and the indicator follows it.
    const ro = new ResizeObserver(() => measure());
    const measure = () => {
      el.querySelectorAll<HTMLElement>('[role="tab"]').forEach((t) => ro.observe(t));
      const active = el.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!active) return setPos(null);
      setPos((prev) => ({ x: active.offsetLeft, w: active.offsetWidth, ready: prev !== null }));
    };
    ro.observe(el);
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ["data-state"], childList: true, characterData: true });
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, []);
  return (
    <T.List ref={list} className={join(s.list, className)} {...p}>
      {children}
      {pos && <span className={s.indicator} data-ready={pos.ready} style={{ width: pos.w, transform: `translateX(${pos.x}px)` }} aria-hidden="true" />}
    </T.List>
  );
}

/** `count` "pending" keeps the count's place empty while it loads, so the tabs after it do not move. */
export function Tab({ className, count, children, ...p }: ComponentProps<typeof T.Trigger> & { count?: number | "pending" }) {
  return (
    <T.Trigger className={join(s.tab, className)} {...p}>
      {children}
      {count === "pending" ? <span className={`${s.count} ${s.pending}`} aria-hidden="true">0</span> : count !== undefined && <span className={s.count}>{count}</span>}
    </T.Trigger>
  );
}

export function TabPanel({ className, ...p }: ComponentProps<typeof T.Content>) {
  return <T.Content className={join(s.panel, className)} {...p} />;
}
