// The page header pattern (DESIGN.md 10.2): title, one line of context, actions on the right.
import type { ReactNode } from "react";
import s from "./PageHeader.module.css";

export function PageHeader({ title, meta, actions, visuallyHiddenTitle = false }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; visuallyHiddenTitle?: boolean }) {
  return (
    <header className={s.header}>
      <div className={s.text}>
        <h1 className={visuallyHiddenTitle ? "visually-hidden" : s.title}>{title}</h1>
        {meta && <p className={s.meta}>{meta}</p>}
      </div>
      {actions && <div className={s.actions}>{actions}</div>}
    </header>
  );
}
