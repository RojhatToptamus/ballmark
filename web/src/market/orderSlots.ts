// Order slots for limit orders. A book has 8 slots, and the LimitMatcher's PlaceOrder clears the slot it is given
// without checking it, so a slot chosen from an old snapshot can overwrite a resting order. The slot is therefore
// chosen just before signing, from a fresh read of the book, and stays reserved while its transaction is in flight,
// so two quick placements in this tab cannot pick the same slot. Two tabs of the same wallet can still race within
// the moment between the read and the confirmation; only the program can close that gap.
import { MAX_ORDERS, type OwnOrder } from "@ballmark/sdk";

const reserved = new Map<string, Set<number>>();

export interface Slot { index: number; release: () => void }

/** Reserves the lowest slot that holds no order and no placement in flight; null when all 8 are taken. */
export function reserveSlot(book: string, orders: OwnOrder[]): Slot | null {
  const held = reserved.get(book) ?? new Set<number>();
  for (let i = 0; i < MAX_ORDERS; i++) {
    if (held.has(i) || orders.some((o) => o.index === i)) continue;
    held.add(i);
    reserved.set(book, held);
    return { index: i, release: () => held.delete(i) };
  }
  return null;
}

/** True when the slot still holds the order the user chose to cancel. */
export const sameOrder = (a: OwnOrder, b: OwnOrder) => a.index === b.index && a.side === b.side && a.price === b.price && a.qty === b.qty && a.marketId === b.marketId;
