// Operations health: the levels at which the operator must act.
import { test } from "node:test";
import assert from "node:assert/strict";
import { opsProblems, type OpsInput } from "../../src/guardian/ops.ts";

const t = { minAdminLamports: 2_000_000_000n, minRelayWei: 10_000_000_000_000_000n, maxOracleAgeSlots: 600, maxReviewSeconds: 1_800, maxDeliverySeconds: 900 };
const fine: OpsInput = { adminLamports: 4_000_000_000n, relayWei: 50_000_000_000_000_000n, oracleAgeSlots: 100, claim: null };

test("nothing to do: no problems", () => assert.deepEqual(opsProblems(fine, t), []));

test("low balances are reported in SOL and ETH", () => {
  const p = opsProblems({ ...fine, adminLamports: 1_500_000_000n, relayWei: 5_000_000_000_000_000n }, t);
  assert.equal(p.length, 2);
  assert.match(p[0], /1\.500 SOL, below 2\.000 SOL/);
  assert.match(p[1], /0\.0050 ETH, below 0\.0100 ETH/);
});

test("without an EVM connection the relay balance is not checked", () => assert.deepEqual(opsProblems({ ...fine, relayWei: null }, t), []));

test("a stale oracle is reported", () => assert.match(opsProblems({ ...fine, oracleAgeSlots: 601 }, t)[0], /601 slots/));

test("a claim under review past the limit, and a verified claim not delivered", () => {
  const review = opsProblems({ ...fine, claim: { id: "c1", status: "UNDER_REVIEW", secondsSinceAssertion: 1_801, delivered: false } }, t);
  assert.match(review[0], /c1 is under review for 30 minutes/);
  assert.deepEqual(opsProblems({ ...fine, claim: { id: "c1", status: "UNDER_REVIEW", secondsSinceAssertion: 600, delivered: false } }, t), []);
  assert.match(opsProblems({ ...fine, claim: { id: "c2", status: "APPROVED", secondsSinceAssertion: 2_701, delivered: false } }, t)[0], /c2 is verified but not delivered/);
  assert.deepEqual(opsProblems({ ...fine, claim: { id: "c2", status: "APPROVED", secondsSinceAssertion: 9_000, delivered: true } }, t), []);
});
