import { useRef } from "react";

/**
 * Keys that appeared since the list was first shown, for the confirmation tint of a new row (DESIGN.md 8). Rows of
 * the first render are not new, so a page load does not flash.
 */
export function useNewKeys(keys: string[] | null): Set<string> {
  const seen = useRef<Set<string> | null>(null);
  const fresh = useRef(new Set<string>());
  if (keys === null) return fresh.current;
  if (seen.current === null) {
    seen.current = new Set(keys);
    return fresh.current;
  }
  for (const k of keys) if (!seen.current.has(k)) {
    seen.current.add(k);
    fresh.current.add(k);
  }
  return fresh.current;
}
