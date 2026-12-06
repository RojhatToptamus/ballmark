// Self-service transfer fees on a demo market: the operator's switch, one at a time, a cooldown, a band around the
// market's own mark, and daily limits on submissions, EVM fees and outstanding bonds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoSubmits, demoTransferProblem, demoUsage, type DemoClaim, type DemoTransferInput } from "../../src/guardian/demo-transfers.ts";

const rules = { minFactorBps: 5_000n, maxFactorBps: 20_000n, cooldownSeconds: 1_800, maxPerDay: 3, maxWeiPerDay: 20_000_000_000_000_000n, maxOpenBonds: 2 };
const now = Date.parse("2026-12-06T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const base: DemoTransferInput = { fee: 1_500_000n, mark: 1_000_000n, opened: true, claims: [], submitting: false, nowMs: now };
const done = (minutesAgo: number): DemoClaim => ({ status: "DONE", history: [{ at: ago(minutesAgo), status: "DONE" }] });
const own = (status: DemoClaim["status"], minutesAgo: number, o: Partial<DemoClaim> = {}): DemoClaim =>
  ({ status, history: [], selfService: { requestedAt: ago(minutesAgo) }, ...o });

test("only with the operator's switch on and a fictional player", () => {
  assert.equal(autoSubmits(true, true), true);
  assert.equal(autoSubmits(true, false), false);
  assert.equal(autoSubmits(false, true), false);
});

test("a fee inside the band on an open, quiet market is accepted", () => assert.equal(demoTransferProblem(base, rules), null));

test("the band is 0.5 to 2 times the mark, both ends included", () => {
  assert.equal(demoTransferProblem({ ...base, fee: 500_000n }, rules), null);
  assert.equal(demoTransferProblem({ ...base, fee: 2_000_000n }, rules), null);
  assert.match(demoTransferProblem({ ...base, fee: 499_999n }, rules)!, /between EUR 0\.5m and EUR 2m/);
  assert.match(demoTransferProblem({ ...base, fee: 2_000_001n }, rules)!, /0\.5 to 2 times the mark/);
});

test("one fee at a time; a disputed claim holds a bond but does not block the next", () => {
  for (const status of ["UNDER_REVIEW", "APPROVED", "CARRYING"] as const)
    assert.match(demoTransferProblem({ ...base, claims: [{ status, history: [] }] }, rules)!, /another transfer fee is on its way/);
  assert.match(demoTransferProblem({ ...base, submitting: true }, rules)!, /another transfer fee/);
  assert.equal(demoTransferProblem({ ...base, claims: [{ status: "UNDER_REVIEW", history: [], uma: { disputed: true } }] }, rules), null);
});

test("a cooldown follows each fixing", () => {
  assert.match(demoTransferProblem({ ...base, claims: [done(10)] }, rules)!, /in 20 minutes/);
  assert.equal(demoTransferProblem({ ...base, claims: [done(31)] }, rules), null);
});

test("the daily submission limit counts self-service claims of the last 24 hours", () => {
  const three = [own("DONE", 300), own("REJECTED", 200), own("DONE", 100)];
  assert.match(demoTransferProblem({ ...base, claims: three }, rules)!, /daily limit of 3/);
  assert.equal(demoTransferProblem({ ...base, claims: [own("DONE", 25 * 60), ...three.slice(1)] }, rules), null, "a claim older than 24 hours no longer counts");
  assert.equal(demoTransferProblem({ ...base, claims: [{ status: "DONE", history: [] }, ...three.slice(1)] }, rules), null, "operator submissions do not count");
});

test("the daily fee budget counts the measured EVM fees of the last 24 hours", () => {
  const fees = (wei: string, minutesAgo: number) => ({ at: ago(minutesAgo), wei });
  const spent = own("DONE", 120, { evmFees: [fees("15000000000000000", 120), fees("5000000000000000", 60)] });
  assert.match(demoTransferProblem({ ...base, claims: [spent] }, rules)!, /network fees \(0\.0200 ETH\) is used/);
  const older = own("DONE", 120, { evmFees: [fees("15000000000000000", 25 * 60), fees("5000000000000000", 60)] });
  assert.equal(demoTransferProblem({ ...base, claims: [older] }, rules), null);
});

test("outstanding bonds: self-service claims under review, also disputed ones", () => {
  const disputed = (m: number) => own("UNDER_REVIEW", m, { uma: { disputed: true } });
  assert.match(demoTransferProblem({ ...base, claims: [disputed(26 * 60), disputed(27 * 60)] }, rules)!, /2 bonds are still posted/);
  assert.deepEqual(demoUsage([disputed(10), own("DONE", 20), { status: "UNDER_REVIEW", history: [] }], now), { submissions24h: 2, weiSpent24h: 0n, openBonds: 1 });
});

test("nothing is submitted before the opening", () => assert.match(demoTransferProblem({ ...base, opened: false }, rules)!, /not opened/));
