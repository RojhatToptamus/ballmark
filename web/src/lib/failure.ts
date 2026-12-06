// User-facing text for a failed read. It names no endpoint and no protocol detail; the technical cause goes to
// the console once per distinct failure, and the status bar shows it in a tooltip.
import { ApiFailure } from "./api";

const logged = new Set<string>();

function logOnce(e: unknown) {
  const key = e instanceof ApiFailure ? `${e.kind}:${e.status ?? ""}:${e.path.split("?")[0]}` : e instanceof Error ? e.message : String(e);
  if (logged.has(key)) return;
  logged.add(key);
  console.warn("[ballmark]", e instanceof ApiFailure ? `${e.path}: ${e.message}` : e);
}

/** One sentence for the error state of a region. */
export function describeFailure(e: unknown): string {
  logOnce(e);
  if (e instanceof ApiFailure) {
    if (e.kind === "unreachable") return "The market service cannot be reached right now. This view updates when it answers again.";
    if (e.kind === "invalid") return "The market service sent data this app cannot read, so none of it is shown.";
    if (e.status === 404) return "The market service does not offer this information yet.";
    return "The market service could not answer. This view updates when it does.";
  }
  return "The test network cannot be reached right now. This view updates when it answers again.";
}

/** One sentence for a refused write (a proposal, a decision): the guardian's own reason when it gave one. */
export function describeRefusal(e: unknown): string {
  if (e instanceof ApiFailure && e.kind === "http") {
    if (e.status === 401) return "Your session ended. Sign in again.";
    if (e.reason) {
      logOnce(e);
      const text = e.reason.charAt(0).toUpperCase() + e.reason.slice(1);
      return /[.!?]$/.test(text) ? text : `${text}.`;
    }
  }
  return describeFailure(e);
}
