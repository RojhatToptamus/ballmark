// The test market maker's quoting rules (agents/src/market-maker/quotes.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsReplace, quotes, sizing, type QuoteConfig, type QuoteInput } from "../src/market-maker/quotes.ts";

const E6 = 1_000_000n;
const cfg: QuoteConfig = { spreadBps: 100, levels: 2, levelStepBps: 50, size: 20n * E6, maxPosition: 100n * E6, maxOracleAgeSlots: 600, quoteDuringAssertion: false };
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  phase: "OPEN", mark: 5n * E6, band: { low: 4_850_000n, high: 5_150_000n }, oracleAgeSlots: 10, feedActive: false, activeClaim: false,
  position: 0n, freeCollateral: 10_000n * E6, ...over,
});

test("quotes two levels per side around the mark, inside the band", () => {
  const r = quotes(input(), cfg);
  assert.equal(r.stopped, null);
  assert.deepEqual(r.quotes.map((q) => [q.index, q.side, q.price, q.qty]), [
    [0, "bid", 4_950_000n, 20n * E6], [1, "ask", 5_050_000n, 20n * E6], [2, "bid", 4_925_000n, 20n * E6], [3, "ask", 5_075_000n, 20n * E6],
  ]);
});

test("never quotes outside the trade band", () => {
  const r = quotes(input(), { ...cfg, spreadBps: 250, levelStepBps: 200 });
  for (const q of r.quotes) assert.ok(q.price >= 4_850_000n && q.price <= 5_150_000n);
});

test("stops while the market is not open, a fixing runs, a fee is on its way, or the oracle is stale", () => {
  assert.match(quotes(input({ phase: "FIXING_CARRYING" }), cfg).stopped ?? "", /phase is FIXING_CARRYING/);
  assert.match(quotes(input({ phase: "PRE_OPENING" }), cfg).stopped ?? "", /PRE_OPENING/);
  assert.match(quotes(input({ feedActive: true }), cfg).stopped ?? "", /fixing is running/);
  assert.match(quotes(input({ activeClaim: true }), cfg).stopped ?? "", /on its way/);
  assert.equal(quotes(input({ activeClaim: true }), { ...cfg, quoteDuringAssertion: true }).stopped, null);
  assert.match(quotes(input({ oracleAgeSlots: 601 }), cfg).stopped ?? "", /stale/);
});

test("the inventory cap removes the side that would grow the position", () => {
  const long = quotes(input({ position: 100n * E6 }), cfg).quotes;
  assert.ok(long.every((q) => q.side === "ask"), "at the cap long: asks only");
  const nearly = quotes(input({ position: -90n * E6 }), cfg).quotes.filter((q) => q.side === "ask");
  assert.deepEqual(nearly.map((q) => q.qty), [10n * E6], "10 units of room on the short side");
});

test("free collateral limits the opening part at 1x; reducing a position needs none", () => {
  const poor = quotes(input({ freeCollateral: 50n * E6 }), cfg).quotes; // 50 USDC buys 10 units at about 5
  assert.equal(poor.filter((q) => q.side === "bid").reduce((s, q) => s + q.qty, 0n) <= 11n * E6, true);
  const short = quotes(input({ freeCollateral: 0n, position: -30n * E6 }), cfg).quotes;
  assert.deepEqual(short.filter((q) => q.side === "bid").map((q) => q.qty), [20n * E6, 10n * E6], "bids that only close the 30-unit short");
  assert.equal(short.filter((q) => q.side === "ask").length, 0, "no collateral for new shorts");
});

test("a resting order is replaced when it is missing, filled in part or its price moved beyond the threshold", () => {
  const want = { index: 0, side: "bid" as const, price: 4_950_000n, qty: 20n * E6 };
  assert.equal(needsReplace(undefined, want, 25), true);
  assert.equal(needsReplace({ side: "bid", price: 4_950_000n, qty: 5n * E6 }, want, 25), true);
  assert.equal(needsReplace({ side: "bid", price: 4_955_000n, qty: 20n * E6 }, want, 25), false);
  assert.equal(needsReplace({ side: "bid", price: 4_970_000n, qty: 20n * E6 }, want, 25), true);
});

const notionals = { levelNotional: 500n * E6, inventoryCap: 8_000n * E6, resizeBps: 500 };

test("sizes come from notionals: 500 test USDC per level and an 8,000 cap at mark 5 are 100 and 1,600 units", () => {
  assert.deepEqual(sizing(5n * E6, notionals, null), { mark: 5n * E6, size: 100n * E6, maxPosition: 1_600n * E6 });
  assert.deepEqual(sizing(0n, notionals, null), { mark: 0n, size: 0n, maxPosition: 0n });
});

test("sizes are derived again only after the mark moved more than 5% from the sizing mark", () => {
  const first = sizing(5n * E6, notionals, null);
  assert.equal(sizing(5_250_000n, notionals, first), first, "+5.0%: kept");
  assert.equal(sizing(4_750_000n, notionals, first), first, "-5.0%: kept");
  const up = sizing(5_250_001n, notionals, first);
  assert.notEqual(up, first);
  assert.equal(up.mark, 5_250_001n);
  assert.equal(up.size, (500n * E6 * E6) / 5_250_001n);
  // the reference is the sizing mark, not the last mark: two moves of 3% resize on the second
  const a = sizing(5_150_000n, notionals, first), b = sizing(5_304_500n, notionals, a);
  assert.equal(a, first);
  assert.notEqual(b, first);
});

test("four levels per side at 1.0, 1.5, 2.0 and 2.5% from the mark, sized in notional, inside the ±3% band", () => {
  const sz = sizing(5n * E6, notionals, null);
  const r = quotes(input(), { ...cfg, levels: 4, spreadBps: 100, levelStepBps: 50, size: sz.size, maxPosition: sz.maxPosition });
  assert.deepEqual(r.quotes.filter((q) => q.side === "bid").map((q) => q.price), [4_950_000n, 4_925_000n, 4_900_000n, 4_875_000n]);
  assert.deepEqual(r.quotes.filter((q) => q.side === "ask").map((q) => q.price), [5_050_000n, 5_075_000n, 5_100_000n, 5_125_000n]);
  assert.ok(r.quotes.every((q) => q.qty === 100n * E6 && q.price >= 4_850_000n && q.price <= 5_150_000n));
  assert.ok(r.quotes.every((q) => (q.side === "bid" ? q.price < 5n * E6 : q.price > 5n * E6)), "never crosses the mark");
});

test("makers A and B of a market interleave: 8 distinct levels a side inside the band, 6,000 test USDC per side", async () => {
  const { MAKER_A_DEFAULTS: A, MAKER_B_DEFAULTS: B } = await import("../src/config.ts");
  const side = (c: typeof A, s: "bid" | "ask") => {
    const sz = sizing(5n * E6, { levelNotional: BigInt(c.levelNotionalUsdc) * E6, inventoryCap: BigInt(c.inventoryCapUsdc) * E6, resizeBps: c.resizeBps }, null);
    return quotes(input({ freeCollateral: BigInt(c.collateralTargetUsdc) * E6 }), { ...cfg, levels: c.levels, spreadBps: c.spreadBps, levelStepBps: c.levelStepBps, size: sz.size, maxPosition: sz.maxPosition }).quotes.filter((q) => q.side === s);
  };
  const bids = [...side(A, "bid"), ...side(B, "bid")].sort((x, y) => (x.price > y.price ? -1 : 1));
  assert.deepEqual(bids.map((q) => q.price), [4_975_000n, 4_960_000n, 4_945_000n, 4_930_000n, 4_915_000n, 4_900_000n, 4_885_000n, 4_870_000n]);
  assert.equal(bids.reduce((s, q) => s + q.qty, 0n), 1_200n * E6, "6,000 test USDC at the mark of 5: 4 × 100 + 4 × 200 units");
  const asks = [...side(A, "ask"), ...side(B, "ask")];
  assert.equal(new Set(asks.map((q) => q.price)).size, 8);
  assert.ok(asks.every((q) => q.price <= 5_150_000n));
  // the collateral target covers the cap plus twice the larger side
  for (const c of [A, B]) assert.ok(c.collateralTargetUsdc >= c.inventoryCapUsdc + 2 * c.levels * c.levelNotionalUsdc);
});
