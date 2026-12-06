// The shared state machine: transitions, the daily loss budget and its reset at 00:00 UTC, funding from the faucet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_DEFAULTS, MAKER_DEFAULTS } from "../src/config.ts";
import { decideMaker, initialMakerMemory } from "../src/market-maker/agent.ts";
import { afterAction, deposited, funding, initialMemory, roll, stateOf, type Memory } from "../src/state.ts";
import { E6, own, portfolio, snapshot, T0 } from "./fixtures.ts";

test("operator state wins over guards; a guard blocks a running agent", () => {
  assert.equal(stateOf("active", null), "running");
  assert.equal(stateOf("active", "SOL below 0.005"), "blocked");
  assert.equal(stateOf("paused", null), "paused");
  assert.equal(stateOf("paused", "SOL below 0.005"), "paused");
  assert.equal(stateOf("stopped", "the market phase is DEFICIT"), "stopped");
});

test("transitions through decide(): running → blocked → running, paused, stopped and back", () => {
  let m: Memory<ReturnType<typeof initialMakerMemory>> = { ...initialMemory(initialMakerMemory()), startFaucetDone: true, faucetNextAt: Infinity };
  const seen: string[] = [];
  const step = (s: ReturnType<typeof snapshot>) => { m = decideMaker(s, MAKER_DEFAULTS, m).memory; seen.push(m.state); };
  step(snapshot());
  step(snapshot({ guardian: { phase: "OPEN", activeClaim: true } }));
  step(snapshot());
  m = { ...m, operator: "paused" }; step(snapshot());
  m = { ...m, operator: "stopped" }; step(snapshot());
  m = { ...m, operator: "active" }; step(snapshot());
  assert.deepEqual(seen, ["running", "blocked", "running", "paused", "stopped", "running"]);
  assert.equal(m.blockedReason, null, "the reason is cleared when the block ends");
});

test("the daily loss budget compares with 00:00 UTC and resets by itself on the next UTC day", () => {
  const evening = Date.parse("2026-12-06T23:59:59.000Z"), midnight = Date.parse("2026-12-07T00:00:01.000Z");
  let m: Memory<ReturnType<typeof initialMakerMemory>> = { ...initialMemory(initialMakerMemory()), startFaucetDone: true, faucetNextAt: Infinity };
  // first round of the day at 08:00 with 60,000: the day's reference and the first value
  m = decideMaker(snapshot({ now: Date.parse("2026-12-06T08:00:00.000Z"), portfolio: portfolio(60_000n * E6) }), MAKER_DEFAULTS, m).memory;
  assert.deepEqual(m.acct, { day: "2026-12-06", dayStartValue: 60_000n * E6, firstValue: 60_000n * E6 });
  // 5,000 lost by the evening: blocked, orders cancelled
  const late = decideMaker(snapshot({ now: evening, portfolio: portfolio(55_000n * E6), orders: [own(0, "bid", 4_950_000n, E6)] }), MAKER_DEFAULTS, m);
  assert.equal(late.memory.state, "blocked");
  assert.match(late.memory.blockedReason ?? "", /daily loss budget/);
  assert.deepEqual(late.actions, [{ kind: "cancel", index: "all" }]);
  // after midnight UTC the value then is the new reference: running again, without the operator
  const next = decideMaker(snapshot({ now: midnight, portfolio: portfolio(55_000n * E6) }), MAKER_DEFAULTS, late.memory);
  assert.equal(next.memory.state, "running");
  assert.deepEqual(next.memory.acct, { day: "2026-12-07", dayStartValue: 55_000n * E6, firstValue: 60_000n * E6 });
});

test("pending profit counts; deposits raise both references so that they are not profit", () => {
  const a = roll({ day: null, dayStartValue: null, firstValue: null }, 1_000n * E6, T0);
  assert.equal(roll(a, null, T0), a, "no portfolio: unchanged");
  const d = deposited(a, 500n * E6);
  assert.deepEqual(d, { day: "2026-12-06", dayStartValue: 1_500n * E6, firstValue: 1_500n * E6 });
  assert.deepEqual(roll(d, 1_400n * E6, T0 + 1000), d, "same day: references kept");
});

test("funding: the faucet once at start and while low (respecting its cooldown), then accounts, then the deposit", () => {
  const m = initialMemory(null);
  assert.deepEqual(funding(snapshot(), m, 1_000), { kind: "faucet" }, "at start");
  const asked = afterAction(m, { kind: "faucet" }, true, T0, { cooldownSeconds: 3_600 });
  assert.equal(asked.startFaucetDone, true);
  assert.equal(asked.faucetNextAt, T0 + 3_600_000);
  assert.equal(funding(snapshot(), asked, 1_000), null, "funded: 10,000 ≥ 1,000");
  assert.equal(funding(snapshot({ portfolio: portfolio(500n * E6) }), asked, 1_000), null, "low but in the cooldown");
  assert.deepEqual(funding(snapshot({ portfolio: portfolio(500n * E6), now: T0 + 3_600_000 }), asked, 1_000), { kind: "faucet" });
  assert.deepEqual(funding(snapshot({ lamports: 9_999_999n, now: T0 + 3_600_000 }), asked, 1_000), { kind: "faucet" }, "low SOL");
  assert.equal(funding(snapshot({ faucetEnabled: false }), m, 1_000), null, "faucet off");
  const refused = afterAction(m, { kind: "faucet" }, false, T0, { cooldownSeconds: 3_600, retryAfterSeconds: 120 });
  assert.equal(refused.faucetNextAt, T0 + 120_000, "a 429 names the wait");
  // no accounts yet: created once the wallet has the SOL for the rent
  assert.deepEqual(funding(snapshot({ accountsReady: false, portfolio: null, lamports: 20_000_000n }), asked, 1_000), { kind: "create-accounts" });
  assert.equal(funding(snapshot({ accountsReady: false, portfolio: null, lamports: 10_000_000n }), asked, 1_000), null);
  assert.deepEqual(funding(snapshot({ walletUsdc: 10_000n * E6 }), asked, 1_000), { kind: "deposit", amount: 10_000n * E6 });
  const dep = afterAction({ ...asked, acct: { day: "2026-12-06", dayStartValue: 0n, firstValue: 0n } }, { kind: "deposit", amount: 10_000n * E6 }, true, T0, { cooldownSeconds: 3_600 });
  assert.equal(dep.acct.dayStartValue, 10_000n * E6);
});

test("a blocked agent still funds itself; a paused or stopped one does not", () => {
  const m = { ...initialMemory(initialMakerMemory()) };
  const s = snapshot({ accountsReady: false, portfolio: null, lamports: 0n });
  const d = decideMaker(s, MAKER_DEFAULTS, m);
  assert.equal(d.memory.state, "blocked");
  assert.equal(d.blocked, "no trading account yet");
  assert.deepEqual(d.actions, [{ kind: "faucet" }]);
  assert.deepEqual(decideMaker(s, MAKER_DEFAULTS, { ...m, operator: "paused" }).actions, []);
  assert.deepEqual(decideMaker(s, MAKER_DEFAULTS, { ...m, operator: "stopped" }).actions, []);
  // the bots' target is 1,000 test USDC, the maker's 50,000
  assert.equal(BOT_DEFAULTS.collateralTargetUsdc, 1_000);
  assert.equal(MAKER_DEFAULTS.collateralTargetUsdc, 50_000);
});
