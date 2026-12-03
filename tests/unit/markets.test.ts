// GET /markets, indexed figures: given only when the store's history is complete for them, never partial sums.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../src/guardian/store.ts";
import { DAY_SECONDS, indexedFigures } from "../../src/guardian/markets.ts";
import type { MarketEvent, Trade } from "../../src/sdk/api-types.ts";

const now = 1_800_000_000, start = now - DAY_SECONDS, asOfSlot = 10_000;
let n = 0;
function store(o: { originTime?: number; marks?: [number, string, ("opening" | "follow")?][]; trades?: [number | null, bigint, bigint][]; gaps?: number[] } = {}) {
  const s = new Store(":memory:");
  if (o.originTime !== undefined) s.setMeta("originTime", o.originTime);
  for (const [time, price, kind] of o.marks ?? []) {
    const signature = `m${n++}`;
    s.addMark({ signature, slot: n, blockTime: time, price: BigInt(price) });
    if (kind) s.setOracleKind(signature, kind);
  }
  for (const [time, qty, price] of o.trades ?? []) s.addTrade({ id: `t${n++}:0`, signature: `t${n}`, slot: n, blockTime: time, qty: qty.toString(), price: price.toString() } as unknown as Trade);
  for (const time of o.gaps ?? []) s.addEvent({ id: `gap:${n++}`, type: "guardian", level: "warning", at: new Date(time * 1000).toISOString(), slot: n, signature: null, message: "gap" } as MarketEvent);
  return s;
}
const figures = (s: Store, o: { createdAt?: number; indexedThrough?: number | null } = {}) =>
  indexedFigures(s, { now, createdAt: o.createdAt ?? now - 3 * DAY_SECONDS, indexedThrough: o.indexedThrough === undefined ? asOfSlot : o.indexedThrough, asOfSlot });

test("a market younger than 24 hours, indexed from its beginning: sums of all its trades, no mark 24 h ago", () => {
  const s = store({ originTime: now - 7_200, marks: [[now - 7_000, "5000000", "opening"], [now - 100, "5100000", "follow"]],
    trades: [[now - 3_600, 10_000_000n, 5_000_000n], [now - 60, 4_000_000n, 5_100_000n]] });
  assert.deepEqual(figures(s, { createdAt: now - 7_100 }), {
    mark24hAgo: null, opening: { price: "5000000", blockTime: now - 7_000 }, volume24hUsdc: "70400000", trades24h: 2,
    mark24h: [{ t: now - 7_000, p: "5000000" }, { t: now - 100, p: "5100000" }], indexedSince: now - 7_200,
  });
});

test("window boundaries: the mark at the start counts as 24 h ago; a trade exactly at the start is outside the window", () => {
  const s = store({ originTime: now - 3 * DAY_SECONDS, marks: [[start - 100, "4000000"], [start, "4500000"], [start + 1, "4600000"]],
    trades: [[start, 1_000_000n, 4_500_000n], [start + 1, 2_000_000n, 4_600_000n]] });
  const f = figures(s);
  assert.equal(f.mark24hAgo, "4500000");
  assert.deepEqual([f.volume24hUsdc, f.trades24h], ["9200000", 1]);
});

test("a gap inside the window makes the 24-hour figures null; a gap at or before its start does not", () => {
  const base = { originTime: now - 3 * DAY_SECONDS, marks: [[start - 50, "4000000"]] as [number, string][], trades: [[now - 10, 1_000_000n, 5_000_000n]] as [number, bigint, bigint][] };
  assert.deepEqual(figures(store({ ...base, gaps: [start + 10] })), { mark24hAgo: null, opening: null, volume24hUsdc: null, trades24h: null, mark24h: null, indexedSince: start + 10 });
  const atStart = figures(store({ ...base, gaps: [start] }));
  assert.deepEqual([atStart.mark24hAgo, atStart.volume24hUsdc, atStart.trades24h, atStart.indexedSince], ["4000000", "5000000", 1, start]);
});

test("no 24-hour sums from an indexer that is behind, from an unknown origin, or from history that misses the beginning", () => {
  const s = store({ originTime: now - 3 * DAY_SECONDS, marks: [[start - 50, "4000000"]], trades: [[now - 10, 1_000_000n, 5_000_000n]] });
  const behind = figures(s, { indexedThrough: asOfSlot - 151 });
  assert.deepEqual([behind.mark24hAgo, behind.volume24hUsdc, behind.trades24h], ["4000000", null, null], "the mark 24 h ago does not depend on the indexer's lag");
  assert.equal(figures(s, { indexedThrough: null }).volume24hUsdc, null);
  const unknown = figures(store({ trades: [[now - 10, 1_000_000n, 5_000_000n]], marks: [[now - 20, "5000000", "opening"]] }));
  assert.deepEqual(unknown, { mark24hAgo: null, opening: { price: "5000000", blockTime: now - 20 }, volume24hUsdc: null, trades24h: null, mark24h: null, indexedSince: null });
  // the first indexed transaction is later than the deployment's creation: earlier history may be missing
  const late = figures(store({ originTime: now - 3_600, trades: [[now - 10, 1_000_000n, 5_000_000n]] }), { createdAt: now - 7_200 });
  assert.deepEqual([late.volume24hUsdc, late.trades24h, late.indexedSince], [null, null, now - 3_600]);
});

test("a trade without a block time that may fall in the window makes the sums null", () => {
  const s = store({ originTime: now - 3 * DAY_SECONDS, marks: [[start - 50, "4000000"]], trades: [[now - 10, 1_000_000n, 5_000_000n], [null, 1_000_000n, 5_000_000n]] });
  assert.equal(figures(s).volume24hUsdc, null);
});

test("the 24-hour mark series: at most 48 points, the last mark per 30 minutes, from the opening", () => {
  // a young market: a heartbeat at the placeholder before the opening is left out; the opening's bucket shows the opening
  const young = store({ originTime: now - 7_200, marks: [[now - 7_100, "1000000", "follow"], [now - 7_000, "5000000", "opening"], [now - 6_990, "5001000", "follow"],
    [now - 3_000, "5002000", "follow"], [now - 2_000, "5003000", "follow"]] });
  assert.deepEqual(figures(young, { createdAt: now - 7_100 }).mark24h, [{ t: now - 7_000, p: "5000000" }, { t: now - 6_990, p: "5001000" }, { t: now - 2_000, p: "5003000" }],
    "the opening first, then each bucket's last mark: [opening, 5001000] → 5001000; [5002000, 5003000] → 5003000");
  // a market a few minutes old whose mark moved inside one bucket: the opening and the current mark
  const minutes = store({ originTime: now - 300, marks: [[now - 240, "5000000", "opening"], [now - 120, "7500000", "follow"], [now - 10, "10000000", "follow"]] });
  assert.deepEqual(figures(minutes, { createdAt: now - 280 }).mark24h, [{ t: now - 240, p: "5000000" }, { t: now - 10, p: "10000000" }]);
  // an older market with a mark every 10 minutes: 48 points, one per bucket, each the bucket's last
  const marks: [number, string, ("opening" | "follow")?][] = [[start - 3_600, "5000000", "opening"]];
  for (let t = start - 600; t <= now; t += 600) marks.push([t, String(5_000_000 + (t - start))]);
  const dense = figures(store({ originTime: now - 3 * DAY_SECONDS, marks })).mark24h!;
  assert.equal(dense.length, 48);
  assert.deepEqual(dense[0], { t: start + 1_800, p: String(5_000_000 + 1_800) });
  assert.deepEqual(dense.at(-1), { t: now, p: String(5_000_000 + DAY_SECONDS) });
  // an empty first bucket shows the mark in effect at the window's start
  const sparse = figures(store({ originTime: now - 3 * DAY_SECONDS, marks: [[start - 100, "3900000", "opening"], [start - 50, "4000000"], [now - 100, "4100000"]] })).mark24h;
  assert.deepEqual(sparse, [{ t: start, p: "4000000" }, { t: now - 100, p: "4100000" }]);
  // not opened yet: nothing to draw
  assert.deepEqual(figures(store({ originTime: now - 600, marks: [[now - 300, "1000000", "follow"]] }), { createdAt: now - 500 }).mark24h, []);
});
