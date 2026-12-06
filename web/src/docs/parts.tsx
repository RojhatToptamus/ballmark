// Building blocks of a documentation page. Prose stays plain HTML; these add anchors, figures and the two kinds of note.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { fixed } from "../lib/format";
import s from "./docs.module.css";

export function DocPage({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className={s.pageHead}>
        <h1 className={s.title}>{title}</h1>
        {lead && <p className={s.lead}>{lead}</p>}
      </header>
      <div className={s.prose}>{children}</div>
    </>
  );
}

/** A section with a stable anchor. The # link copies nothing; it is the address of the section. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={id}>
      <h2 id={id} className={s.h2}>
        <a href={`#${id}`} className={s.anchor}>
          {title}
        </a>
      </h2>
      {children}
    </section>
  );
}

export function Sub({ id, title }: { id: string; title: string }) {
  return (
    <h3 id={id} className={s.h3}>
      <a href={`#${id}`} className={s.anchor}>
        {title}
      </a>
    </h3>
  );
}

/** A figure on a panel. `wide`: a generated diagram (docs/diagrams) without a panel, which brings its own regions and
 *  grows into the free space right of the text column, up to its drawn width. */
export function Figure({ caption, children, label, wide }: { caption: ReactNode; children: ReactNode; label?: string; wide?: boolean }) {
  return (
    <figure className={wide ? s.figureWide : s.figure} aria-label={label}>
      {children}
      <figcaption className={s.caption}>{caption}</figcaption>
    </figure>
  );
}

/** A risk beside the mechanism that causes it, or what differs on the test deployment. */
export function Note({ kind, title, children }: { kind: "risk" | "testnet"; title: string; children: ReactNode }) {
  return (
    <aside className={kind === "risk" ? s.risk : s.testnet} aria-label={title}>
      <p className={s.noteTitle}>{title}</p>
      {children}
    </aside>
  );
}

export const Formula = ({ children }: { children: ReactNode }) => <p className={s.formula}>{children}</p>;

/** A link to another documentation section. */
export const D = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to}>{children}</Link>;

export const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

/** E6 amount in test USDC with two decimals, or a price with the given decimals. */
export const usd = (v: bigint, decimals = 2) => fixed(v, decimals);
export const mark = (v: bigint, decimals = 2) => fixed(v, decimals);
export const qty = (v: bigint) => fixed(v, 0);

/** Numbers in prose: tabular digits, never broken across lines. */
export const N = ({ children }: { children: ReactNode }) => <span className={s.num}>{children}</span>;
