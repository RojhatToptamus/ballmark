import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import s from "./pages.module.css";

export function NotFoundPage() {
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>Page not found</h1>
        <p className={s.lead}>
          There is nothing at this address. <Link to="/">Go to the market</Link>
        </p>
      </header>
    </div>
  );
}

/** Shown when a page fails to render. */
export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>This page could not be shown</h1>
        <p className={s.lead}>{message}</p>
        <p className={s.lead}>
          <a href="/">Reload the market</a>
        </p>
      </header>
    </div>
  );
}
