// The market maker's decide(): quotes while running, cancels on every block, replaces only what changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAKER_DEFAULTS } from "../src/config.ts";
import { decideMaker, initialMakerMemory, type MakerMemory } from "../src/market-maker/agent.ts";
import { initialMemory, type Action, type Memory } from "../src/state.ts";
import { E6, market, own, portfolio, position, resting, snapshot, T0 } from "./fixtures.ts";

const c = MAKER_DEFAULTS;
/** Funded and asked the faucet already, so that decide() goes straight to quoting. */
const mem = (over: Partial<Memory<MakerMemory>> = {}): Memory<MakerMemory> =>
  ({ ...initialMemory(initialMakerMemory()), startFaucetDone: true, faucetNextAt: T0 + 3_600_000, ...over });
const places = (a: Action[]) => a.filter((x) => x.kind === "place").map((x) => (x.kind === "place" ? x.order : null)!);

test("running: four levels per side of 500 test USDC notional around the mark", () => {
  const d = decideMaker(snapshot(), c, mem());
  assert.equal(d.memory.state, "running");
  assert.equal(d.blocked, undefined);
  const o = places(d.actions);
  assert.equal(o.length, 8);
  assert.ok(o.every((q) => q.qty === 100n * E6));
  assert.deepEqual(o.map((q) => q.price).sort(), [4_875_000n, 4_900_000n, 4_925_000n, 4_950_000n, 5_050_000n, 5_075_000n, 5_100_000n, 5_125_000n].sort());
  assert.deepEqual(d.memory.strategy.sizing?.mark, 5n * E6);
});

test("every guard blocks with its reason and cancels resting orders", () => {
  const orders = [own(0, "bid", 4_950_000n, 100n * E6)];
  const day = mem({ acct: { day: "2026-12-06", dayStartValue: 10_000n * E6, firstValue: 10_000n * E6 } });
  const cases: [Partial<Parameters<typeof snapshot>[0]>, RegExp][] = [
    [{ guardian: null }, /guardian API does not answer/],
    [{ guardian: { phase: "FIXING_CARRYING", activeClaim: false } }, /phase is FIXING_CARRYING/],
    [{ guardian: { phase: "PRE_OPENING", activeClaim: false } }, /^the market phase is PRE_OPENING$/],
    [{ guardian: { phase: "OPEN", activeClaim: true } }, /transfer claim is active/],
    [{ feedActive: true }, /feed is active/],
    [{ feedActive: null }, /feed account could not be read/],
    [{ market: market({ oracleAgeSlots: 601n }) }, /older than 600 slots/],
    [{ lamports: 4_999_999n }, /SOL below 0.005/],
    [{ portfolio: portfolio(5_000n * E6) }, /daily loss budget is used \(5000 of 5000/],
  ];
  for (const [over, reason] of cases) {
    const d = decideMaker(snapshot({ orders, ...over }), c, day);
    assert.equal(d.memory.state, "blocked", String(reason));
    assert.match(d.blocked ?? "", reason);
    assert.match(d.memory.blockedReason ?? "", reason);
    assert.deepEqual(d.actions.filter((a) => a.kind !== "faucet"), [{ kind: "cancel", index: "all" }], String(reason));
  }
  // a loss just below the budget does not block
  assert.equal(decideMaker(snapshot({ portfolio: portfolio(5_000n * E6 + 1n) }), c, day).memory.state, "running");
  // no orders: nothing to cancel
  assert.deepEqual(decideMaker(snapshot({ guardian: null }), c, mem()).actions, []);
});

test("orders that match the wanted quotes stay; a moved or partly filled one is replaced; an unused slot is cancelled", () => {
  const first = decideMaker(snapshot(), c, mem());
  const want = places(first.actions);
  const orders = want.map((q) => own(q.index, q.side, q.price, q.qty));
  assert.deepEqual(decideMaker(snapshot({ orders }), c, first.memory).actions, [], "nothing to do");
  // slot 0 is 0.3% off, slot 3 partly filled, slot 7 not wanted with 3 levels
  const changed = orders.map((o) => (o.index === 0 ? { ...o, price: o.price - 15_000n } : o.index === 3 ? { ...o, qty: 40n * E6 } : o));
  const d = decideMaker(snapshot({ orders: changed }), { ...c, levels: 3 }, first.memory);
  assert.deepEqual(places(d.actions).map((q) => q.index).sort(), [0, 3]);
  assert.deepEqual(d.actions.filter((a) => a.kind === "cancel"), [{ kind: "cancel", index: 6 }, { kind: "cancel", index: 7 }]);
});

test("a 3% mark move keeps the sizes; only prices change", () => {
  const first = decideMaker(snapshot(), c, mem());
  const moved = decideMaker(snapshot({ market: market({ markPrice: 5_150_000n }) }), c, first.memory);
  assert.ok(places(moved.actions).every((q) => q.qty === 100n * E6), "sizes from the sizing at 5.000000");
  assert.equal(moved.memory.strategy.sizing?.mark, 5n * E6);
  const far = decideMaker(snapshot({ market: market({ markPrice: 5_500_000n }) }), c, first.memory);
  assert.equal(far.memory.strategy.sizing?.mark, 5_500_000n, "10%: new sizes");
  assert.ok(places(far.actions).every((q) => q.qty === (500n * E6 * E6) / 5_500_000n));
});

test("the inventory cap in notional removes the side that would grow the position", () => {
  const s = snapshot({ portfolio: portfolio(20_000n * E6, position("long", 1_600n * E6)) });
  const o = places(decideMaker(s, c, mem()).actions);
  assert.ok(o.length > 0 && o.every((q) => q.side === "ask"));
});

test("paused cancels and keeps the position; stopped cancels and closes against other makers", () => {
  const orders = [own(1, "ask", 5_050_000n, 100n * E6)];
  const pos = portfolio(10_000n * E6, position("long", 50n * E6));
  const p = decideMaker(snapshot({ orders, portfolio: pos }), c, mem({ operator: "paused" }));
  assert.equal(p.memory.state, "paused");
  assert.deepEqual(p.actions, [{ kind: "cancel", index: "all" }]);
  const sides = market({ oiLong: 50n * E6, rawBasisLong: 50n * E6, oiShort: 50n * E6, rawBasisShort: 50n * E6 });
  const st = decideMaker(snapshot({ orders, portfolio: pos, market: sides, book: [resting(0, "bid", 4_900_000n, 80n * E6)] }), c, mem({ operator: "stopped" }));
  assert.equal(st.memory.state, "stopped");
  assert.equal(st.actions[0].kind, "cancel");
  const close = st.actions[1];
  assert.ok(close?.kind === "take" && close.reduce && close.side === "sell" && close.qty === 50n * E6);
  // stopped with no order to close against: it waits and says so
  const wait = decideMaker(snapshot({ portfolio: pos, market: sides }), c, mem({ operator: "stopped" }));
  assert.deepEqual(wait.actions, []);
  assert.match(wait.notes?.[0] ?? "", /no resting order/);
});
