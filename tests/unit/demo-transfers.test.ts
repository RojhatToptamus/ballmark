// Self-service transfer fees on a demo market: one at a time, a cooldown, a band around the market's own mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoSubmits, demoTransferProblem, type DemoTransferInput } from "../../src/guardian/demo-transfers.ts";

const rules = { enabled: true, minFactorBps: 5_000n, maxFactorBps: 20_000n, cooldownSeconds: 1_800 };
const now = Date.parse("2026-12-06T12:00:00Z");
const base: DemoTransferInput = { fee: 1_500_000n, mark: 1_000_000n, opened: true, fictional: true, claims: [], submitting: false, nowMs: now };
const done = (minutesAgo: number) => ({ status: "DONE" as const, history: [{ at: new Date(now - minutesAgo * 60_000).toISOString(), status: "DONE" as const }] });

test("only a fictional market with the rule enabled submits by itself", () => {
  assert.equal(autoSubmits(rules, true), true);
  assert.equal(autoSubmits(rules, false), false);
  assert.equal(autoSubmits({ ...rules, enabled: false }, true), false);
});

test("a fee inside the band on an open, quiet market is accepted", () => assert.equal(demoTransferProblem(base, rules), null));

test("the band is 0.5 to 2 times the mark, both ends included", () => {
  assert.equal(demoTransferProblem({ ...base, fee: 500_000n }, rules), null);
  assert.equal(demoTransferProblem({ ...base, fee: 2_000_000n }, rules), null);
  assert.match(demoTransferProblem({ ...base, fee: 499_999n }, rules)!, /between EUR 0\.5m and EUR 2m/);
  assert.match(demoTransferProblem({ ...base, fee: 2_000_001n }, rules)!, /0\.5 to 2 times the mark/);
});

test("one fee at a time: a claim on its way or a running submission blocks the next", () => {
  for (const status of ["UNDER_REVIEW", "APPROVED", "CARRYING"] as const)
    assert.match(demoTransferProblem({ ...base, claims: [{ status, history: [] }] }, rules)!, /another transfer fee is on its way/);
  assert.match(demoTransferProblem({ ...base, submitting: true }, rules)!, /another transfer fee/);
  assert.equal(demoTransferProblem({ ...base, claims: [{ status: "REJECTED", history: [] }] }, rules), null);
});

test("a cooldown follows each fixing", () => {
  assert.match(demoTransferProblem({ ...base, claims: [done(10)] }, rules)!, /in 20 minutes/);
  assert.equal(demoTransferProblem({ ...base, claims: [done(31)] }, rules), null);
});

test("nothing is submitted before the opening", () => assert.match(demoTransferProblem({ ...base, opened: false }, rules)!, /not opened/));
