// An activity bot's decide(): flat, or in one position. When flat it opens at a random time after the last close,
// sized at a random share of the open interest's notional (clamped), on a side drawn so that its own opening trades
// net out over time: P(buy) = clamp(0.5 − ledger / 2,000 test USDC, 0.1, 0.9), where the ledger sums its opening
// notionals (buys plus, sells minus). No price is used as a reference. It closes after a random hold with a reduce
// trade, and takes only resting orders within takeWithinBps of the mark. The random source is injected.
import type { BotConfig } from "../config.ts";
import { planTake } from "../../../src/sdk/planner.ts";
import { closeAction, E6, runAgent, takeFrom, type Action, type Decision, type Memory, type Snapshot } from "../state.ts";

export interface BotMemory {
  /** No open before this time (ms); null: not scheduled yet. */
  nextOpenAt: number | null;
  /** Close the position at this time (ms); null while flat. */
  closeAt: number | null;
  /** Signed notional of its own opening trades (E6 test USDC): buys plus, sells minus. */
  ledger: bigint;
  /** An open that was sent last round; it enters the ledger once the position shows on chain. */
  pendingOpen: { side: "buy" | "sell"; notional: bigint } | null;
}
export const initialBotMemory = (): BotMemory => ({ nextOpenAt: null, closeAt: null, ledger: 0n, pendingOpen: null });

export type Random = () => number;
const MINUTE = 60_000;
/** Wait before an open is tried again after it could not be planned or did not fill. */
export const RETRY_MS = MINUTE;
const LEDGER_SCALE = 2_000n * E6;

const uniform = (rand: Random, lo: number, hi: number) => lo + rand() * (hi - lo);
/** Probability of a buy for a ledger (E6 test USDC). */
export const buyProbability = (ledger: bigint) => Math.min(0.9, Math.max(0.1, 0.5 - Number(ledger) / Number(LEDGER_SCALE)));

/** Notional of an open: a share of the larger side of the open interest, clamped to [minUsdc, maxUsdc]. */
export function openNotional(s: Snapshot, c: BotConfig, rand: Random): bigint {
  const oi = s.market.oiLong > s.market.oiShort ? s.market.oiLong : s.market.oiShort;
  const bps = BigInt(Math.round(uniform(rand, c.sizeMinBps, c.sizeMaxBps)));
  const want = (oi * s.market.markPrice) / E6 * bps / 10_000n, lo = BigInt(c.minUsdc) * E6, hi = BigInt(c.maxUsdc) * E6;
  return want < lo ? lo : want > hi ? hi : want;
}

export function botStrategy(rand: Random) {
  return (s: Snapshot, c: BotConfig, m0: BotMemory): { actions: Action[]; strategy: BotMemory; notes?: string[] } => {
    let m = { ...m0 };
    const pos = s.portfolio!.position, now = s.now;
    const actions: Action[] = s.orders.length ? [{ kind: "cancel", index: "all" }] : []; // a bot rests no orders
    const hold = () => now + Math.round(uniform(rand, c.holdMin, c.holdMax) * MINUTE);
    const gap = () => now + Math.round(uniform(rand, c.minGapMin, c.maxGapMin) * MINUTE);

    if (m.pendingOpen) {
      const p = m.pendingOpen;
      if (pos && (pos.side === "long") === (p.side === "buy")) m = { ...m, ledger: m.ledger + (p.side === "buy" ? p.notional : -p.notional), closeAt: hold() };
      m = { ...m, pendingOpen: null };
    }
    if (pos) {
      if (m.closeAt === null) m = { ...m, closeAt: hold() }; // a position it did not open in this memory
      if (now < m.closeAt!) return { actions, strategy: m };
      const close = closeAction(s, c.takeWithinBps);
      return close ? { actions: [...actions, close], strategy: m } : { actions, strategy: m, notes: [`no resting order within ${c.takeWithinBps} bps to close against`] };
    }
    if (m.closeAt !== null) m = { ...m, closeAt: null, nextOpenAt: gap() }; // closed (by it, or by liquidation)
    if (m.nextOpenAt === null) m = { ...m, nextOpenAt: gap() };
    if (now < m.nextOpenAt!) return { actions, strategy: m };

    const side = rand() < buyProbability(m.ledger) ? "buy" : "sell";
    const mark = s.market.markPrice, w = BigInt(c.takeWithinBps);
    let notional = openNotional(s, c, rand);
    // 1x: the whole notional is margin; keep 2% for fees and rounding
    const affordable = (s.portfolio!.withdrawable * 98n) / 100n;
    if (notional > affordable) notional = affordable;
    const qty = mark > 0n ? (notional * E6) / mark : 0n;
    if (qty <= 0n) return { actions, strategy: { ...m, nextOpenAt: now + RETRY_MS }, notes: ["no free collateral to open"] };
    const limitPrice = side === "buy" ? (mark * (10_000n + w)) / 10_000n : (mark * (10_000n - w)) / 10_000n;
    const plan = planTake(s.book, { side, qty, limitPrice, excludeOwner: s.wallet }, s.market);
    const take = takeFrom(plan, false);
    if (!take) return { actions, strategy: { ...m, nextOpenAt: now + RETRY_MS }, notes: [`no resting ${side === "buy" ? "ask" : "bid"} within ${c.takeWithinBps} bps of the mark`] };
    return { actions: [...actions, take], strategy: { ...m, nextOpenAt: now + RETRY_MS, pendingOpen: { side, notional: plan.notional } } };
  };
}

export const decideBot = (s: Snapshot, c: BotConfig, m: Memory<BotMemory>, rand: Random = Math.random): Decision<BotMemory> => runAgent(s, c, m, botStrategy(rand));
