// The documentation frame: page list on the left (a menu on phones), one text column, previous and next at the end.
// The docs render outside PageGate, so they need no wallet, no RPC node and no answer from the guardian.
import { useEffect, useLayoutEffect, useRef } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { DOC_PAGES } from "./nav";
import s from "./docs.module.css";

export function DocsLayout() {
  const { pathname, hash } = useLocation();
  const path = pathname.replace(/\/+$/, "") || "/docs";
  const index = DOC_PAGES.findIndex((p) => p.path === path);
  const current = DOC_PAGES[index];
  const prev = index > 0 ? DOC_PAGES[index - 1] : null;
  const next = index >= 0 && index < DOC_PAGES.length - 1 ? DOC_PAGES[index + 1] : null;
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    document.title = current ? `${current.title} · Ballmark docs` : "Ballmark docs";
    if (menu.current) menu.current.open = false;
  }, [current]);

  // Deep links: scroll to the section named in the address, or to the top for a new page.
  useLayoutEffect(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) {
        el.scrollIntoView();
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);

  const links = DOC_PAGES.map((p) => (
    <li key={p.path}>
      <NavLink to={p.path} end className={s.navLink} aria-current={p.path === path ? "page" : undefined} data-active={p.path === path}>
        {p.title}
      </NavLink>
    </li>
  ));

  return (
    <div className={s.layout}>
      <nav className={s.sidebar} aria-label="Documentation">
        <p className={s.navTitle}>Documentation</p>
        <ul className={s.navList}>{links}</ul>
      </nav>
      <details className={s.phoneMenu} ref={menu}>
        <summary className={s.phoneSummary}>
          <span className={s.navTitle}>Docs</span>
          <span>{current?.title ?? "Pages"}</span>
        </summary>
        <nav aria-label="Documentation">
          <ul className={s.navList}>{links}</ul>
        </nav>
      </details>
      <article className={s.article}>
        <Outlet />
        {current && (
          <nav className={s.pager} aria-label="Previous and next page">
            {prev ? (
              <Link to={prev.path} className={s.pagerLink}>
                <span className={s.pagerLabel}>Previous</span>
                {prev.title}
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link to={next.path} className={`${s.pagerLink} ${s.pagerNext}`}>
                <span className={s.pagerLabel}>Next</span>
                {next.title}
              </Link>
            )}
          </nav>
        )}
      </article>
    </div>
  );
}
