// The non-data states of a region: loading (skeleton sized like the content), empty and error.
import type { CSSProperties, ReactNode } from "react";
import s from "./states.module.css";

export function Skeleton({ width, height = 16, className }: { width: CSSProperties["width"]; height?: number; className?: string }) {
  return <span className={[s.skeleton, className].filter(Boolean).join(" ")} style={{ width, height }} aria-hidden="true" />;
}

interface StateProps {
  title: string;
  children?: ReactNode;
  /** Less vertical padding, for narrow regions. */
  compact?: boolean;
  /** Fills a region of fixed height (chart, book) and centers the message in it. */
  fill?: boolean;
}

const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

/** An empty region: what is missing, and what to do about it. */
export function Empty({ title, children, action, compact, fill }: StateProps & { action?: ReactNode }) {
  return (
    <div className={cls(s.empty, compact && s.compact, fill && s.fill)}>
      <p className={s.emptyTitle}>{title}</p>
      {children && <p className={s.emptyBody}>{children}</p>}
      {action && <div className={s.action}>{action}</div>}
    </div>
  );
}

/** A region whose data could not be read. */
export function Failure({ title, children, compact, fill }: StateProps) {
  return (
    <div className={cls(s.empty, s.failure, compact && s.compact, fill && s.fill)} role="status">
      <p className={s.emptyTitle}>{title}</p>
      {children && <p className={s.emptyBody}>{children}</p>}
    </div>
  );
}

/** Shown next to values that are kept from the last successful read while refreshing fails. */
export function Delayed({ children }: { children: ReactNode }) {
  return (
    <p className={s.delayed} role="status">
      {children}
    </p>
  );
}
