// planTake and planClose follow the LimitMatcher's fill rules (LimitMatcher.lean tryFillOrderSlot).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { planClose, planTake, fillPrice, MAX_FILLS_PER_TRANSACTION } from "../../src/sdk/planner.ts";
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
