// The test market maker's quoting rules (src/mm/quotes.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsReplace, quotes, type QuoteConfig, type QuoteInput } from "../../src/mm/quotes.ts";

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
