// A whole-page message: a refusal, a check in progress or a missing page. Left-aligned in the page column.
import type { ReactNode } from "react";
import s from "./PageMessage.module.css";

export function PageMessage({ title, children, action, busy = false }: { title?: string; children?: ReactNode; action?: ReactNode; busy?: boolean }) {
  return (
    <div className={s.message} aria-busy={busy || undefined} role={busy ? "status" : undefined}>
      {title && <h1 className={s.title}>{title}</h1>}
      {children && <div className={busy ? s.busy : s.body}>{children}</div>}
      {action && <div className={s.action}>{action}</div>}
    </div>
  );
}
