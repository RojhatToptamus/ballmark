// An activity bot's decide() with a seeded random source: timing, size, side, close after the hold, the cycle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_DEFAULTS } from "../src/config.ts";
import { buyProbability, decideBot, initialBotMemory, openNotional, RETRY_MS, type BotMemory } from "../src/activity/agent.ts";
import { initialMemory, type Action, type Memory } from "../src/state.ts";
import { E6, market, MIN, portfolio, position, resting, seeded, sequence, snapshot, T0 } from "./fixtures.ts";

const c = BOT_DEFAULTS;
const mem = (strategy: Partial<BotMemory> = {}): Memory<BotMemory> =>
  ({ ...initialMemory({ ...initialBotMemory(), ...strategy }), startFaucetDone: true, faucetNextAt: T0 + 3_600_000 });
const book = [resting(0, "bid", 4_950_000n, 1_000n * E6), resting(1, "ask", 5_050_000n, 1_000n * E6)];
const takes = (a: Action[]) => a.filter((x): x is Extract<Action, { kind: "take" }> => x.kind === "take");
const long = (qty: bigint) => ({ portfolio: portfolio(10_000n * E6, position("long", qty)), market: market({ oiLong: qty, rawBasisLong: qty, oiShort: qty, rawBasisShort: qty }) });

test("flat at start: the first open is scheduled 8 to 20 minutes ahead", () => {
  const early = decideBot(snapshot({ book }), c, mem(), sequence(0));
  assert.equal(early.memory.strategy.nextOpenAt, T0 + 8 * MIN);
  assert.deepEqual(early.actions, []);
  const late = decideBot(snapshot({ book }), c, mem(), sequence(0.999_999));
  assert.ok(late.memory.strategy.nextOpenAt! > T0 + 19.9 * MIN && late.memory.strategy.nextOpenAt! <= T0 + 20 * MIN);
  const before = decideBot(snapshot({ book, now: T0 + 7 * MIN }), c, early.memory, sequence(0));
  assert.deepEqual(before.actions, [], "nothing before the scheduled time");
});

test("at the scheduled time it opens against the best order within 1.5% of the mark", () => {
  const d = decideBot(snapshot({ book }), c, mem({ nextOpenAt: T0 }), sequence(0.2, 0));
  const [t] = takes(d.actions);
  assert.equal(t.side, "buy", "0.2 < P(buy) 0.5");
  assert.equal(t.reduce, false);
  assert.equal(t.qty, 10n * E6, "no open interest yet: the 50 test USDC minimum, 10 units at mark 5");
  assert.equal(t.notional, 50_500_000n, "10 units at the ask 5.05");
  assert.equal(t.groups[0][0].limitPrice, 5_050_000n);
  assert.deepEqual(d.memory.strategy.pendingOpen, { side: "buy", notional: 50_500_000n });
  assert.equal(d.memory.strategy.nextOpenAt, T0 + RETRY_MS, "tried again in a minute if it does not fill");
  const sell = takes(decideBot(snapshot({ book }), c, mem({ nextOpenAt: T0 }), sequence(0.7, 0)).actions)[0];
  assert.equal(sell.side, "sell");
});

test("orders beyond 1.5% of the mark are not taken", () => {
  const far = [resting(0, "bid", 4_920_000n, 1_000n * E6), resting(1, "ask", 5_080_000n, 1_000n * E6)];
  for (const r of [0.2, 0.7]) {
    const d = decideBot(snapshot({ book: far }), c, mem({ nextOpenAt: T0 }), sequence(r, 0));
    assert.deepEqual(takes(d.actions), []);
    assert.match(d.notes?.[0] ?? "", /within 150 bps/);
    assert.equal(d.memory.strategy.nextOpenAt, T0 + RETRY_MS);
  }
});

test("size: 1% to 5% of the larger open-interest side's notional, clamped to 50..500 test USDC", () => {
  const s = (oi: bigint) => snapshot({ market: market({ oiLong: oi, oiShort: oi / 2n }) });
  assert.equal(openNotional(s(0n), c, sequence(0.5)), 50n * E6);
  assert.equal(openNotional(s(2_000n * E6), c, sequence(0)), 100n * E6, "1% of 10,000");
  assert.equal(openNotional(s(2_000n * E6), c, sequence(0.5)), 300n * E6, "3% of 10,000");
  assert.equal(openNotional(s(2_000n * E6), c, sequence(0.999_999)), 500n * E6, "5% of 10,000");
  assert.equal(openNotional(s(100_000n * E6), c, sequence(0)), 500n * E6, "clamped to the maximum");
  // the larger side counts
  assert.equal(openNotional(snapshot({ market: market({ oiLong: 0n, oiShort: 2_000n * E6 }) }), c, sequence(0)), 100n * E6);
  const rand = seeded(7);
  for (let i = 0; i < 500; i++) {
    const n = openNotional(s(BigInt(i) * 100n * E6), c, rand);
    assert.ok(n >= 50n * E6 && n <= 500n * E6);
  }
});

test("side probability follows its own ledger, between 0.1 and 0.9", () => {
  assert.equal(buyProbability(0n), 0.5);
  assert.equal(buyProbability(400n * E6), 0.3);
  assert.equal(buyProbability(-400n * E6), 0.7);
  assert.equal(buyProbability(10_000n * E6), 0.1);
  assert.equal(buyProbability(-10_000n * E6), 0.9);
  const rand = seeded(42);
  let buys = 0;
  for (let i = 0; i < 2_000; i++) {
    const t = takes(decideBot(snapshot({ book }), c, mem({ nextOpenAt: T0, ledger: 5_000n * E6 }), rand).actions)[0];
    if (t.side === "buy") buys++;
  }
  assert.ok(buys > 140 && buys < 260, `about 10% buys after a long buy run, got ${buys} of 2000`);
});

test("the open enters the ledger once the position shows, and the close is scheduled 30 to 120 minutes ahead", () => {
  const pending = mem({ nextOpenAt: T0 + RETRY_MS, pendingOpen: { side: "buy", notional: 50_500_000n }, ledger: 100n * E6 });
  const d = decideBot(snapshot({ book, ...long(10n * E6) }), c, pending, sequence(0));
  assert.equal(d.memory.strategy.ledger, 150_500_000n);
  assert.equal(d.memory.strategy.pendingOpen, null);
  assert.equal(d.memory.strategy.closeAt, T0 + 30 * MIN);
  assert.deepEqual(d.actions, []);
  assert.equal(decideBot(snapshot({ book, ...long(10n * E6) }), c, pending, sequence(0.999_999)).memory.strategy.closeAt! > T0 + 119.9 * MIN, true);
  // the open did not fill: nothing enters the ledger
  const failed = decideBot(snapshot({ book, now: T0 + 10_000 }), c, pending, sequence(0));
  assert.equal(failed.memory.strategy.ledger, 100n * E6);
  assert.equal(failed.memory.strategy.pendingOpen, null);
});

test("after the hold it closes with a reduce trade within 1.5% of the mark, then schedules the next open", () => {
  const holding = mem({ closeAt: T0 + 30 * MIN });
  assert.deepEqual(decideBot(snapshot({ book, ...long(10n * E6), now: T0 + 29 * MIN }), c, holding, sequence(0)).actions, []);
  const d = decideBot(snapshot({ book, ...long(10n * E6), now: T0 + 30 * MIN }), c, holding, sequence(0));
  const [t] = takes(d.actions);
  assert.ok(t.reduce && t.side === "sell" && t.qty === 10n * E6 && t.groups[0][0].limitPrice === 4_950_000n);
  const far = [resting(0, "bid", 4_900_000n, 1_000n * E6)];
  const none = decideBot(snapshot({ book: far, ...long(10n * E6), now: T0 + 30 * MIN }), c, holding, sequence(0));
  assert.deepEqual(none.actions, []);
  assert.match(none.notes?.[0] ?? "", /close/);
  // flat again: the next open 8 to 20 minutes later
  const after = decideBot(snapshot({ book, now: T0 + 31 * MIN }), c, d.memory, sequence(0.5));
  assert.equal(after.memory.strategy.closeAt, null);
  assert.equal(after.memory.strategy.nextOpenAt, T0 + 31 * MIN + 14 * MIN);
});

test("a position it did not open (restart, lost memory) gets a hold and is closed later", () => {
  const d = decideBot(snapshot({ book, ...long(10n * E6) }), c, mem(), sequence(0));
  assert.equal(d.memory.strategy.closeAt, T0 + 30 * MIN);
  assert.deepEqual(d.actions, []);
});

test("a paused bot (the default until the operator resumes it) never asks the faucet and never trades", () => {
  const fresh = initialMemory(initialBotMemory(), "paused");
  assert.equal(fresh.state, "paused");
  const poor = snapshot({ book, accountsReady: false, portfolio: null, lamports: 0n });
  assert.deepEqual(decideBot(poor, c, fresh, sequence(0)).actions, []);
  const due = decideBot(snapshot({ book }), c, { ...fresh, strategy: { ...fresh.strategy, nextOpenAt: T0 } }, sequence(0.2, 0));
  assert.deepEqual(due.actions, []);
  assert.equal(due.memory.state, "paused");
  // resumed: it asks the faucet first (not done yet in this process)
  assert.deepEqual(decideBot(poor, c, { ...fresh, operator: "active" }, sequence(0)).actions, [{ kind: "faucet" }]);
});

test("a simulated day: flat and in one position by turns, and its own net opening notional stays small", () => {
  const rand = seeded(2026);
  let m = mem(), now = T0, pos: { side: "long" | "short"; qty: bigint } | null = null, opens = 0, closes = 0, maxAbs = 0n;
  for (let round = 0; round < 6 * 60 * 24; round++, now += 10_000) { // 10-second rounds for one day
    const s = snapshot({ book, now, ...(pos ? { portfolio: portfolio(10_000n * E6, position(pos.side, pos.qty)), market: market({ oiLong: pos.qty, rawBasisLong: pos.qty, oiShort: pos.qty, rawBasisShort: pos.qty }) } : {}) });
    const d = decideBot(s, c, m, rand);
    m = d.memory;
    for (const t of takes(d.actions)) {
      if (t.reduce) { assert.ok(pos, "closes only a position"); pos = null; closes++; }
      else { assert.equal(pos, null, "opens only when flat"); pos = { side: t.side === "buy" ? "long" : "short", qty: t.qty }; opens++; }
    }
    const l = m.strategy.ledger < 0n ? -m.strategy.ledger : m.strategy.ledger;
    if (l > maxAbs) maxAbs = l;
  }
  assert.ok(opens >= 8 && opens <= 20, `opens in a day: ${opens}`);
  assert.ok(closes >= opens - 1 && closes <= opens);
  assert.ok(maxAbs <= 2_000n * E6, `largest |ledger| ${maxAbs / E6} test USDC`);
});
