// The slot of this browser's last confirmed deposit or withdrawal, per wallet and market. The market's indexer reads it
// a few seconds later; until then that market's "P&L since deposit" would count the new deposit as profit, so it is
// not derived. A deposit in one market does not hold back the P&L of another.
import { useSyncExternalStore } from "react";

const slots = new Map<string, number>();
const listeners = new Set<() => void>();

const keyOf = (owner: string, market: string) => `${market}:${owner}`;

/** `market` is the market account's address. */
export function noteFundsSlot(owner: string, market: string, slot: number) {
  const key = keyOf(owner, market);
  if ((slots.get(key) ?? -1) >= slot) return;
  slots.set(key, slot);
  for (const l of listeners) l();
}

export function useFundsSlot(owner: string | null, market: string | null): number | null {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => (owner === null || market === null ? null : (slots.get(keyOf(owner, market)) ?? null)),
  );
}
