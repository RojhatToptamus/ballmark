import { ApiFailure } from "./api";

/** One sentence for a failed read, for the error state of a region. */
export function describeFailure(e: unknown): string {
  if (e instanceof ApiFailure) {
    if (e.kind === "unreachable") return "The guardian API could not be reached. The view updates when it answers again.";
    if (e.kind === "http" && e.status === 404) return `The guardian API does not provide ${e.path.split("?")[0]}.`;
    return e.message;
  }
  return e instanceof Error ? e.message : "The data could not be read.";
}
