import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { Button } from "../ui/Button";
import { PageMessage } from "../ui/PageMessage";

export function NotFoundPage() {
  return (
    <PageMessage title="Page not found" action={<Link to="/">Go to markets</Link>}>
      There is nothing at this address.
    </PageMessage>
  );
}

/** Shown when a page fails to render. RouteErrorPage replaces the whole app frame, so it offers a reload. */
export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  return (
    <PageMessage title="This page could not be shown" action={<Button variant="primary" onClick={() => window.location.assign("/")}>Reload Ballmark</Button>}>
      {message}
    </PageMessage>
  );
}
