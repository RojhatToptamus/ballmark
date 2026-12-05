// Entry price and P&L, derived from the wallet's indexed on-chain history. They are shown only when that history is
// complete (the account creation and everything after it is indexed) and the position it replays matches the
// position on chain; otherwise the reason is shown instead of a number. Nothing here is estimated.
import type { Activity } from "@ballmark/sdk/api-types";

export type Derived<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Every activity entry of the wallet, newest first, and whether it reaches back to the account creation. */
export interface WalletHistory { items: Activity[]; complete: boolean }

const E6 = 1_000_000n;
/** Replayed and on-chain sizes may differ by the ADL index rounding (raw basis × index / 1e9). */
const SIZE_TOLERANCE = 10n;

const abs = (v: bigint) => (v < 0n ? -v : v);
const sign = (v: bigint) => (v < 0n ? -1n : 1n);

export const NOT_COVERED = "The indexed history of this wallet does not reach back to its account creation, so this is not derived.";

/**
 * The position (signed size, E6) and its size-weighted entry price after replaying the history, oldest first.
 * `unknownSize` is set when a liquidation is indexed only by its raw basis (qtyKind "raw"): the size it closed in
 * units is not known, so the replayed size cannot be trusted after it.
 */
export function replay(oldestFirst: Activity[]): { qty: bigint; entry: bigint | null; unknownSize?: true } {
  let qty = 0n, entry: bigint | null = null, unknownSize = false;
  const reduce = (by: bigint) => {
    qty = abs(qty) <= by ? 0n : qty - sign(qty) * by;
    if (qty === 0n) entry = null;
  };
  for (const a of oldestFirst) {
    switch (a.type) {
      case "trade": {
        const q = BigInt(a.qty) * (a.side === "buy" ? 1n : -1n), p = BigInt(a.price);
        if (qty === 0n || sign(qty) === sign(q)) {
          entry = qty === 0n || entry === null ? p : (entry * abs(qty) + p * abs(q)) / (abs(qty) + abs(q));
          qty += q;
        } else if (abs(q) <= abs(qty)) reduce(abs(q));
        else {
          // The fill closes the position and opens the other side at its price.
          qty += q;
          entry = p;
        }
        break;
      }
      case "liquidation":
        if (a.qtyKind === "raw") unknownSize = true;
        reduce(BigInt(a.qty));
        break;
      case "force_close":
        reduce(BigInt(a.qty));
        break;
      case "adl":
        qty = (a.side === "long" ? 1n : -1n) * BigInt(a.qtyAfter);
        if (qty === 0n) entry = null;
        break;
    }
  }
  return unknownSize ? { qty, entry, unknownSize } : { qty, entry };
}

export const RAW_LIQUIDATION = "A liquidation of this wallet is indexed only by its raw basis, so the size it closed in units is not known and no entry price is derived.";

/** Entry price of the open position, or why it is not derived. */
export function entryPrice(history: WalletHistory | undefined, position: { side: "long" | "short"; qty: bigint }): Derived<bigint> {
  if (!history?.complete) return { ok: false, reason: NOT_COVERED };
  const r = replay([...history.items].reverse());
  if (r.unknownSize) return { ok: false, reason: RAW_LIQUIDATION };
  const onChain = (position.side === "long" ? 1n : -1n) * position.qty;
  if (r.entry === null || sign(r.qty) !== sign(onChain) || abs(r.qty - onChain) > SIZE_TOLERANCE)
    return { ok: false, reason: "The indexed fills of this wallet do not add up to the position on chain, so no entry price is derived." };
  return { ok: true, value: r.entry };
}

/** (mark − entry) × size, signed, in USDC (E6). */
export const positionPnl = (side: "long" | "short", qty: bigint, entry: bigint, mark: bigint) => ((mark - entry) * qty * (side === "long" ? 1n : -1n)) / E6;

export const FUNDS_PENDING = "Your latest deposit or withdrawal is not in the indexed history yet, so this is not derived. It appears within a few seconds.";

/** Deposits minus withdrawals, when every one of them is in indexed history. `fundsSlot`: the slot of a deposit or
 *  withdrawal this browser saw confirmed; the history must hold it, or the sum would miss it. */
export function netDeposits(history: WalletHistory | undefined, fundsSlot: number | null = null): Derived<bigint> {
  if (!history?.complete) return { ok: false, reason: NOT_COVERED };
  if (fundsSlot !== null && !history.items.some((a) => (a.type === "deposit" || a.type === "withdraw") && a.slot >= fundsSlot)) return { ok: false, reason: FUNDS_PENDING };
  return {
    ok: true,
    value: history.items.reduce((sum, a) => (a.type === "deposit" ? sum + BigInt(a.amount) : a.type === "withdraw" ? sum - BigInt(a.amount) : sum), 0n),
  };
}
