// The indexed part of GET /markets: the mark 24 hours ago, the opening, and the volume and number of trades of the last
// 24 hours. Figures that need history are given only when the store has that history completely; otherwise they are
// null, never partial sums.
import type { MarketSummary } from "../sdk/api-types.ts";
import type { Store } from "./store.ts";

export const DAY_SECONDS = 86_400;
/** The 24-hour figures need an indexer that is at most this many slots (about a minute) behind the chain read. */
export const CAUGHT_UP_SLOTS = 150;
/** The 24-hour mark series has one point per 30-minute bucket at most: 48 points. */
export const BUCKET_SECONDS = 1_800;
const BUCKETS = DAY_SECONDS / BUCKET_SECONDS;

export type IndexedFigures = Pick<MarketSummary, "mark24hAgo" | "opening" | "volume24hUsdc" | "trades24h" | "mark24h" | "indexedSince">;

/** The mark series of the window (`start`, `start` + 24 h]: the last indexed mark of each 30-minute bucket, oldest
 *  first. Marks before the opening (the placeholder price of a closed market) are left out, and the bucket of the
 *  opening shows the opening itself, so the series of a market younger than 24 hours starts at the opening. For a
 *  market opened before the window, an empty first bucket shows the mark in effect at the window's start. */
function markSeries(store: Store, start: number, now: number, opening: { price: string; slot: number; blockTime: number } | null, atStart: { price: string; slot: number } | null): { t: number; p: string }[] {
  const points: ({ t: number; p: string; fixed?: boolean } | undefined)[] = new Array(BUCKETS).fill(undefined);
  for (const m of store.marksBetween(start, now)) {
    if (opening && m.slot < opening.slot) continue;
    const b = Math.min(BUCKETS - 1, Math.floor((m.blockTime - start - 1) / BUCKET_SECONDS));
    if (points[b]?.fixed) continue;
    points[b] = { t: m.blockTime, p: m.price, fixed: opening?.slot === m.slot };
  }
  if (!points[0] && atStart && (!opening || atStart.slot >= opening.slot)) points[0] = { t: start, p: atStart.price };
  return points.filter((x): x is { t: number; p: string; fixed?: boolean } => x !== undefined).map(({ t, p }) => ({ t, p }));
}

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
  let volume24hUsdc: string | null = null, trades24h: number | null = null, mark24h: { t: number; p: string }[] | null = null;
  if (caughtUp && (fromBeginning || coversStart)) {
    const { trades, undated } = store.tradesAfter(start);
    if (!undated) {
      volume24hUsdc = (trades.reduce((s, t) => s + t.qty * t.price, 0n) / 1_000_000n).toString();
      trades24h = trades.length;
    }
    // indexed from its beginning without an opening: the market has not opened, there is no price to draw yet
    mark24h = !opening && fromBeginning ? [] : markSeries(store, start, o.now, opening, before);
  }
  return {
    mark24hAgo: before?.price ?? null,
    opening: opening ? { price: opening.price, blockTime: opening.blockTime } : null,
    volume24hUsdc, trades24h, mark24h, indexedSince,
  };
}
