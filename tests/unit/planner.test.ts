// planTake and planClose follow the LimitMatcher's fill rules (LimitMatcher.lean tryFillOrderSlot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { planClose, planTake, fillPrice, MAX_FILLS_PER_TRANSACTION } from "../../src/sdk/planner.ts";
import { exactCloseQty, nettedClose, type CloseState } from "../../src/sdk/math.ts";
import type { RestingOrder } from "../../src/sdk/book.ts";
import { ORDER_FLAG } from "../../src/sdk/index.ts";
import { priceBand } from "../../src/sdk/math.ts";

const M = 5_000_000n, market = { markPrice: M, band: priceBand(M, 300n), slot: 1_000n };
const key = () => Keypair.generate().publicKey;
function order(o: Partial<RestingOrder> & Pick<RestingOrder, "side" | "price" | "qty">): RestingOrder {
  return { book: key(), owner: key(), portfolio: key(), index: 0, flags: 0, expirySlot: 0n, ...o };
}

test("buys fill the cheapest asks first and stop at the requested quantity", () => {
  const a = order({ side: "ask", price: 5_100_000n, qty: 50_000_000n }), b = order({ side: "ask", price: 5_050_000n, qty: 30_000_000n });
  const p = planTake([a, b, order({ side: "bid", price: 4_900_000n, qty: 1n })], { side: "buy", qty: 60_000_000n }, market);
  assert.deepEqual(p.fills.map((f) => [f.order, f.qty, f.price, f.mode]), [[b, 30_000_000n, 5_050_000n, 4], [a, 30_000_000n, 5_100_000n, 4]]);
  assert.equal(p.filledQty, 60_000_000n);
  assert.equal(p.unfilledQty, 0n);
  assert.equal(p.averagePrice, (30_000_000n * 5_050_000n + 30_000_000n * 5_100_000n) / 60_000_000n);
  assert.equal(p.worstPrice, 5_100_000n);
});

test("sells fill the highest bids first; the taker's limit and the band bound the prices", () => {
  const inBand = order({ side: "bid", price: 4_950_000n, qty: 10n }), low = order({ side: "bid", price: 4_900_000n, qty: 10n });
  const outside = order({ side: "bid", price: 4_800_000n, qty: 10n }); // band low is 4.85
  const p = planTake([low, outside, inBand], { side: "sell", qty: 100n, limitPrice: 4_900_000n }, market);
  assert.deepEqual(p.fills.map((f) => f.order), [inBand, low]);
  assert.equal(p.unfilledQty, 80n);
});

test("PRICE_IMPROVE orders fill at the mark when the mark is better for the maker", () => {
  const bid = order({ side: "bid", price: 5_100_000n, qty: 1n, flags: ORDER_FLAG.PRICE_IMPROVE });
  const ask = order({ side: "ask", price: 4_900_000n, qty: 1n, flags: ORDER_FLAG.PRICE_IMPROVE });
  assert.equal(fillPrice(bid, market), M);
  assert.equal(fillPrice(ask, market), M);
  assert.equal(fillPrice({ ...bid, price: 4_950_000n }, market), 4_950_000n);
});

test("post-only orders on the wrong side of the mark, expired orders and own orders are skipped", () => {
  const me = key();
  const crossing = order({ side: "ask", price: 4_990_000n, qty: 1n, flags: ORDER_FLAG.POST_ONLY });
  const expired = order({ side: "ask", price: 5_000_000n, qty: 1n, expirySlot: 999n });
  const mine = order({ side: "ask", price: 5_000_000n, qty: 1n, owner: me });
  const ok = order({ side: "ask", price: 5_010_000n, qty: 1n, expirySlot: 1_000n });
  const p = planTake([crossing, expired, mine, ok], { side: "buy", qty: 10n, excludeOwner: me }, market);
  assert.deepEqual(p.fills.map((f) => f.order), [ok]);
});

test("fill-or-kill orders fill only in full; excluded books are left out", () => {
  const fok = order({ side: "ask", price: 5_000_000n, qty: 100n, flags: ORDER_FLAG.FOK }), other = order({ side: "ask", price: 5_010_000n, qty: 100n });
  assert.deepEqual(planTake([fok, other], { side: "buy", qty: 50n }, market).fills.map((f) => f.order), [other]);
  assert.deepEqual(planTake([fok, other], { side: "buy", qty: 100n }, market).fills.map((f) => f.order), [fok]);
  assert.deepEqual(planTake([fok, other], { side: "buy", qty: 100n, excludeBooks: [fok.book] }, market).fills.map((f) => f.order), [other]);
});

test("orders at one price fill in slot order within a book", () => {
  const book = key(), owner = key(), portfolio = key();
  const s1 = order({ side: "ask", price: M, qty: 5n, book, owner, portfolio, index: 1 }), s0 = order({ side: "ask", price: M, qty: 5n, book, owner, portfolio, index: 0 });
  assert.deepEqual(planTake([s1, s0], { side: "buy", qty: 10n }, market).fills.map((f) => f.order.index), [0, 1]);
});

test("reduce-only orders count only when closing, and then fill in mode 1", () => {
  const ro = order({ side: "bid", price: M, qty: 10n, flags: ORDER_FLAG.REDUCE_ONLY }), plain = order({ side: "bid", price: 4_990_000n, qty: 10n });
  assert.deepEqual(planTake([ro, plain], { side: "sell", qty: 10n }, market).fills.map((f) => f.order), [plain]);
  const close = planClose([ro, plain], { side: "long", closeQty: 15n }, market);
  assert.deepEqual(close.fills.map((f) => [f.order, f.qty, f.mode]), [[ro, 10n, 1], [plain, 5n, 4]]);
  assert.equal(close.request.side, "sell");
  assert.equal(planClose([order({ side: "ask", price: M, qty: 3n })], { side: "short", closeQty: 3n }, market).request.side, "buy");
});

test("fills are grouped into transactions", () => {
  const asks = Array.from({ length: 14 }, (_, i) => order({ side: "ask", price: M + BigInt(i), qty: 1n }));
  const p = planTake(asks, { side: "buy", qty: 14n }, market);
  assert.deepEqual(p.groups.map((g) => g.length), [MAX_FILLS_PER_TRANSACTION, MAX_FILLS_PER_TRANSACTION, 14 - 2 * MAX_FILLS_PER_TRANSACTION]);
});

test("a zero quantity is rejected", () => {
  assert.throws(() => planTake([], { side: "buy", qty: 0n }, market), RangeError);
});

/** The LimitMatcher's choice for one TradeWithMatcher leg (tryFillOrderSlot, scanAndFillSlotLoop): the first slot in
 *  index order whose fill price is within the band and no worse than the taker's limit. It consumes the slot. */
function matcherFill(book: RestingOrder[], leg: { buy: boolean; limit: bigint; maxQty: bigint; mode: number }) {
  for (const o of [...book].sort((a, b) => a.index - b.index)) {
    if (o.qty === 0n || o.side !== (leg.buy ? "ask" : "bid")) continue;
    if ((o.flags & ORDER_FLAG.REDUCE_ONLY) && leg.mode !== 1) continue;
    if ((o.flags & ORDER_FLAG.FOK) && leg.maxQty < o.qty) continue;
    const price = fillPrice(o, market);
    if (price === null || (leg.buy ? price > leg.limit : price < leg.limit)) continue;
    const qty = o.qty < leg.maxQty ? o.qty : leg.maxQty;
    o.qty -= qty;
    return { index: o.index, price, qty };
  }
  return null;
}

test("each planned leg makes the matcher pick exactly the planned order, never a worse slot of the same book", () => {
  const book = key(), owner = key(), portfolio = key(), at = (index: number, price: bigint, flags = 0) => order({ side: "ask", price, qty: 10n, book, owner, portfolio, index, flags });
  // slot order differs from price order; slot 3 improves to the mark, slot 4 is fill-or-kill
  const orders = [at(0, 5_100_000n), at(1, 5_000_000n), at(2, 5_050_000n), at(3, 4_900_000n, ORDER_FLAG.PRICE_IMPROVE), at(4, 5_020_000n, ORDER_FLAG.FOK)];
  const plan = planTake(orders, { side: "buy", qty: 45n }, market);
  const live = orders.map((o) => ({ ...o }));
  for (const f of plan.fills) {
    const got = matcherFill(live, { buy: true, limit: f.price, maxQty: f.qty, mode: f.mode });
    assert.deepEqual(got, { index: f.order.index, price: f.price, qty: f.qty });
  }
  assert.deepEqual(plan.fills.map((f) => [f.order.index, f.price]), [[1, 5_000_000n], [3, 5_000_000n], [4, 5_020_000n], [2, 5_050_000n], [0, 5_100_000n]]);
});

test("a close over several fills after ADL stops at the core's close cap instead of opening the other side", () => {
  // the reviewer's numbers: long side open interest 10, raw basis 13; the taker's leg has raw basis 7
  const side = { oiLong: 10n, oiShort: 10n, rawBasisLong: 13n, rawBasisShort: 10n };
  const bids = Array.from({ length: 6 }, (_, i) => order({ side: "bid", price: M, qty: 1n, index: i }));
  const naive = planClose(bids, { side: "long", closeQty: 6n }, market);
  assert.equal(naive.filledQty, 6n, "without the side state: six fills of 1 (the last two would open a short)");
  const plan = planClose(bids, { side: "long", closeQty: 6n, rawBasis: 7n }, { ...market, ...side });
  // raw 7 → 5 → 3 → 1 → 0: each fill of 1 removes ceil(1 × 13 / 10) = 2 raw, the last one the remaining 1
  assert.deepEqual(plan.fills.map((f) => f.qty), [1n, 1n, 1n, 1n]);
  assert.equal(plan.filledQty, 4n);
  assert.equal(plan.unfilledQty, 0n, "the position is closed");
  const big = planClose([order({ side: "bid", price: M, qty: 3n }), order({ side: "bid", price: M, qty: 3n, index: 1 })], { side: "long", closeQty: 6n, rawBasis: 7n }, { ...market, ...side });
  // raw 7: cap 6, fill 3 removes ceil(3.9) = 4 → raw 3: cap ceil(3 × 10 / 13) = 3, fill 3 removes 3 → closed
  assert.deepEqual(big.fills.map((f) => f.qty), [3n, 3n]);
});

test("slippage tolerance: a fill at the mark may move with the mark by the tolerance; other fills keep their price", () => {
  const improve = order({ side: "ask", price: 4_900_000n, qty: 10n, flags: ORDER_FLAG.PRICE_IMPROVE }), plain = order({ side: "ask", price: 5_020_000n, qty: 10n, index: 1 });
  const plan = planTake([improve, plain], { side: "buy", qty: 20n }, market);
  assert.deepEqual(plan.fills.map((f) => [f.price, f.limit]), [[M, 5_005_000n], [5_020_000n, 5_020_000n]], "10 bps by default: 5.00 → limit 5.005");
  assert.equal(plan.worstAcceptablePrice, 5_020_000n);
  assert.equal(plan.slippageBps, 10);
  const sell = planTake([order({ side: "bid", price: 5_100_000n, qty: 10n, flags: ORDER_FLAG.PRICE_IMPROVE })], { side: "sell", qty: 10n, slippageBps: 25 }, market);
  assert.deepEqual(sell.fills.map((f) => [f.price, f.limit]), [[M, 4_987_500n]], "a sell's limit moves down");
  assert.equal(sell.worstAcceptablePrice, 4_987_500n);
  assert.equal(planTake([improve], { side: "buy", qty: 1n, slippageBps: 0 }, market).fills[0].limit, M, "0: exactly the planned price");
  assert.throws(() => planTake([improve], { side: "buy", qty: 1n, slippageBps: 301 }, market), /slippageBps/);
});

test("a netted close against a maker who can close only part of it: closeQty crosses zero by one raw unit, exactCloseQty does not", () => {
  // measured on localnet (pnpm test:close-exact): long side oi 28, raw 88 after ADL; alice raw 60; bob short 8
  const s: CloseState = { leg: 60_000_000n, side: { oi: 28_000_000n, raw: 88_000_000n }, maker: 8_000_000n, other: { oi: 28_000_000n, raw: 28_000_000n } };
  assert.equal(nettedClose(s, 19_090_910n).opened, 1n, "the close cap opens a short of one raw unit");
  assert.equal(exactCloseQty(s), 19_090_909n);
  const r = nettedClose(s, exactCloseQty(s));
  assert.deepEqual([r.state.leg, r.opened], [0n, 0n]);
  // every small state: the exact quantity ends at zero, and no smaller fill crosses
  for (let S = 2n; S <= 24n; S++) for (let O = 1n; O <= S; O++) for (let R = 1n; R <= S; R++) for (let M = 0n; M <= 8n; M++) {
    const st: CloseState = { leg: R, side: { oi: O, raw: S }, maker: M, other: { oi: 8n, raw: 8n } }, q = exactCloseQty(st);
    const end = nettedClose(st, q);
    assert.deepEqual([end.state.leg, end.opened], [0n, 0n], `S ${S} O ${O} R ${R} M ${M}`);
    for (let k = 1n; k < q; k++) assert.equal(nettedClose(st, k).opened, 0n);
  }
  const bids = [order({ side: "bid", price: M, qty: 20_000_000n })];
  const plan = planClose(bids, { side: "long", closeQty: 19_090_910n, rawBasis: 60_000_000n }, { ...market, oiLong: 28_000_000n, rawBasisLong: 88_000_000n, oiShort: 28_000_000n, rawBasisShort: 28_000_000n },
    { makers: new Map([[bids[0].portfolio.toBase58(), 8_000_000n]]) });
  assert.deepEqual([plan.fills[0].qty, plan.unfilledQty], [19_090_909n, 0n]);
});

test("a fill-or-kill order that the exact close would fill only in part is left out", () => {
  const side = { oiLong: 28_000_000n, rawBasisLong: 88_000_000n, oiShort: 28_000_000n, rawBasisShort: 28_000_000n };
  const fok = order({ side: "bid", price: M, qty: 19_090_910n, flags: ORDER_FLAG.FOK }), plain = order({ side: "bid", price: M - 1n, qty: 20_000_000n });
  const makers = new Map([[fok.portfolio.toBase58(), 8_000_000n], [plain.portfolio.toBase58(), 8_000_000n]]);
  const plan = planClose([fok, plain], { side: "long", closeQty: 19_090_910n, rawBasis: 60_000_000n }, { ...market, ...side }, { makers });
  assert.deepEqual(plan.fills.map((f) => [f.order, f.qty]), [[plain, 19_090_909n]], "the FOK order would need 19,090,910; the exact close is 19,090,909");
  assert.equal(plan.unfilledQty, 0n);
});
