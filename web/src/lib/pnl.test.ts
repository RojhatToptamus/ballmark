import type { Activity } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { entryPrice, netDeposits, positionPnl, RAW_LIQUIDATION, replay } from "./pnl";

let n = 0;
const base = () => ({ id: String(n++), signature: null, slot: n, blockTime: null });
const created = (): Activity => ({ ...base(), type: "account_created", portfolio: "p", book: "b" });
const deposit = (amount: string): Activity => ({ ...base(), type: "deposit", amount, capitalAfter: amount });
const withdraw = (amount: string): Activity => ({ ...base(), type: "withdraw", amount, capitalAfter: "0" });
const fill = (side: "buy" | "sell", qty: string, price: string): Activity => ({ ...base(), type: "trade", role: "taker", side, qty, price, markPrice: price, fees: null });
const newestFirst = (...a: Activity[]) => a.reverse();

describe("replay", () => {
  it("averages fills that grow the position, keeps the entry on a partial close", () => {
    const r = replay([fill("buy", "10000000", "5000000"), fill("buy", "30000000", "5400000"), fill("sell", "20000000", "6000000")]);
    expect(r).toEqual({ qty: 20_000_000n, entry: 5_300_000n });
  });
  it("a fill beyond the position flips it at the fill price", () => {
    expect(replay([fill("buy", "10000000", "5000000"), fill("sell", "15000000", "5200000")])).toEqual({ qty: -5_000_000n, entry: 5_200_000n });
  });
  it("liquidation and auto-deleveraging reduce the size and keep the entry", () => {
    const r = replay([
      fill("buy", "20000000", "5000000"),
      { ...base(), type: "adl", side: "long", qtyBefore: "20000000", qtyAfter: "9000000", markPrice: "9000000" },
    ]);
    expect(r).toEqual({ qty: 9_000_000n, entry: 5_000_000n });
    expect(replay([fill("sell", "11000000", "5000000"), { ...base(), type: "liquidation", qty: "11000000", qtyKind: "units", fee: "1", shortfall: "0", markPrice: "9300000" }])).toEqual({ qty: 0n, entry: null });
  });
});

describe("raw liquidations", () => {
  it("a liquidation known only by its raw basis leaves the entry underived", () => {
    const items = newestFirst(created(), deposit("1000000000"), fill("buy", "20000000", "5000000"), { ...base(), type: "liquidation", qty: "8000000", qtyKind: "raw", fee: "1", shortfall: "0", markPrice: "4100000" });
    expect(replay([...items].reverse()).unknownSize).toBe(true);
    expect(entryPrice({ items, complete: true }, { side: "long", qty: 16_000_000n })).toEqual({ ok: false, reason: RAW_LIQUIDATION });
  });
});

describe("entryPrice", () => {
  const history = { items: newestFirst(created(), deposit("1000000000"), fill("buy", "20000000", "5000000")), complete: true };
  it("derives the entry when the history replays to the position on chain", () => {
    expect(entryPrice(history, { side: "long", qty: 19_999_999n })).toEqual({ ok: true, value: 5_000_000n });
  });
  it("says why when the history is incomplete or does not match", () => {
    expect(entryPrice({ ...history, complete: false }, { side: "long", qty: 20_000_000n }).ok).toBe(false);
    expect(entryPrice(history, { side: "long", qty: 10_000_000n }).ok).toBe(false);
    expect(entryPrice(history, { side: "short", qty: 20_000_000n }).ok).toBe(false);
  });
});

describe("P&L", () => {
  it("is (mark − entry) × size, signed by side", () => {
    expect(positionPnl("long", 20_000_000n, 5_000_000n, 5_500_000n)).toBe(10_000_000n);
    expect(positionPnl("short", 20_000_000n, 5_000_000n, 5_500_000n)).toBe(-10_000_000n);
  });
  it("net deposits count deposits and withdrawals only when the history is complete", () => {
    expect(netDeposits({ items: newestFirst(created(), deposit("1000000000"), withdraw("250000000")), complete: true })).toEqual({ ok: true, value: 750_000_000n });
    expect(netDeposits({ items: [], complete: false }).ok).toBe(false);
    // a deposit this browser saw confirmed at a slot the indexed history does not reach yet: not derived
    const items = newestFirst(created(), deposit("1000000000"));
    const last = items[0].slot;
    expect(netDeposits({ items, complete: true }, last + 5)).toMatchObject({ ok: false, reason: expect.stringContaining("not in the indexed history yet") });
    expect(netDeposits({ items, complete: true }, last)).toEqual({ ok: true, value: 1_000_000_000n });
  });
});
