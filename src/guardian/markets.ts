// The indexed part of GET /markets: the mark 24 hours ago, the opening, and the volume and number of trades of the last
// 24 hours. Figures that need history are given only when the store has that history completely; otherwise they are
// null, never partial sums.
import type { MarketSummary } from "../sdk/api-types.ts";
import type { Store } from "./store.ts";

export const DAY_SECONDS = 86_400;
/** The 24-hour figures need an indexer that is at most this many slots (about a minute) behind the chain read. */
export const CAUGHT_UP_SLOTS = 150;

export type IndexedFigures = Pick<MarketSummary, "mark24hAgo" | "opening" | "volume24hUsdc" | "trades24h" | "indexedSince">;

/**
 * `now`: unix seconds. `createdAt`: unix seconds at which the deployment was created. `indexedThrough`: the slot
 * through which the indexer has listed every transaction (null: not yet). `asOfSlot`: the slot of the chain read.
 *
 * The store's history is complete from `indexedSince`: the latest gap (a range of transactions the node no longer had,
 * or a transaction that could not be indexed), or with no gap the block time of the deployment's first indexed
 * transaction. With no gap and that first transaction at or before `createdAt`, the history goes back to the market's
 * beginning, so every window is complete. Otherwise a window from `now − 24 h` is complete only when `indexedSince`
 * is at or before its start. The 24-hour sums also need the indexer to be caught up.
 */
export function indexedFigures(store: Store, o: { now: number; createdAt: number; indexedThrough: number | null; asOfSlot: number }): IndexedFigures {
  const start = o.now - DAY_SECONDS;
  const gap = store.lastGapTime(), originTime = store.meta<number>("originTime");
  const indexedSince = gap ?? (typeof originTime === "number" ? originTime : null);
  const fromBeginning = gap === null && typeof originTime === "number" && originTime <= o.createdAt;
  const coversStart = indexedSince !== null && indexedSince <= start;
  const caughtUp = o.indexedThrough !== null && o.indexedThrough >= o.asOfSlot - CAUGHT_UP_SLOTS;

  const opening = store.latestMarkOfKind("opening");
  const before = coversStart ? store.markAtTime(start) : null;
  let volume24hUsdc: string | null = null, trades24h: number | null = null;
  if (caughtUp && (fromBeginning || coversStart)) {
    const { trades, undated } = store.tradesAfter(start);
    if (!undated) {
      volume24hUsdc = (trades.reduce((s, t) => s + t.qty * t.price, 0n) / 1_000_000n).toString();
      trades24h = trades.length;
    }
  }
  return {
    mark24hAgo: before?.price ?? null,
    opening: opening ? { price: opening.price, blockTime: opening.blockTime } : null,
    volume24hUsdc, trades24h, indexedSince,
  };
}
