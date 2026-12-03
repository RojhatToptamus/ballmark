// The non-data states of a region: loading (a skeleton of the final size), empty, error and delayed.
import type { CSSProperties, ReactNode } from "react";
import { Warning } from "./icons";
import s from "./states.module.css";

/**
 * A placeholder of the final size. `width` is any CSS length: "8ch" for an eight-digit number (tabular digits are
 * one ch wide), "100%" for a line. It is `lines` text lines high, so a value that replaces it does not move anything.
 */
export function Skeleton({ width = "100%", lines, className }: { width?: string; lines?: number; className?: string }) {
  const style = lines === undefined ? { width } : ({ width, "--lines": lines } as CSSProperties);
  return <span className={[s.skeleton, className].filter(Boolean).join(" ")} style={style} aria-hidden="true" />;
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
      <Warning />
      <span>{children}</span>
    </p>
  );
}

/** The loading state of a region whose empty state is a title and one sentence: the same block, as skeletons. */
export function Loading({ compact }: { compact?: boolean }) {
  return (
    <div className={cls(s.empty, compact && s.compact)} aria-busy="true">
      <Skeleton width="16ch" />
      <Skeleton width="min(48ch, 100%)" className={s.emptyBody} />
    </div>
  );
}
