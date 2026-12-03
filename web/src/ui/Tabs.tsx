// Text tabs with a 2 px ink indicator under the active tab (Radix Tabs for keyboard and ARIA).
import * as T from "@radix-ui/react-tabs";
import type { ComponentProps } from "react";
import s from "./Tabs.module.css";

const join = (...c: (string | undefined | false)[]) => c.filter(Boolean).join(" ");

export const Tabs = T.Root;

export function TabList({ className, ...p }: ComponentProps<typeof T.List>) {
  return <T.List className={join(s.list, className)} {...p} />;
}

export function Tab({ className, ...p }: ComponentProps<typeof T.Trigger>) {
  return <T.Trigger className={join(s.tab, className)} {...p} />;
}

export function TabPanel({ className, ...p }: ComponentProps<typeof T.Content>) {
  return <T.Content className={join(s.panel, className)} {...p} />;
}
