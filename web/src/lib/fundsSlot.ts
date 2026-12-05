// The slot of this browser's last confirmed deposit or withdrawal, per wallet. The indexer reads it a few seconds
// later; until then "P&L since deposit" would count the new deposit as profit, so it is not derived.
import { useSyncExternalStore } from "react";

const slots = new Map<string, number>();
const listeners = new Set<() => void>();

export function noteFundsSlot(owner: string, slot: number) {
  if ((slots.get(owner) ?? -1) >= slot) return;
  slots.set(owner, slot);
  for (const l of listeners) l();
}

export function useFundsSlot(owner: string | null): number | null {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => (owner === null ? null : (slots.get(owner) ?? null)),
  );
}
