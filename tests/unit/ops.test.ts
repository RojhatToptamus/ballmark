// Operations health: the levels at which the operator must act, reported by category only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { opsProblems, opsText, type OpsInput } from "../../src/guardian/ops.ts";

const t = { minAdminLamports: 2_000_000_000n, minRelayWei: 10_000_000_000_000_000n, maxOracleAgeSlots: 600, maxReviewSeconds: 1_800, maxDeliverySeconds: 900 };
const fine: OpsInput = { adminLamports: 4_000_000_000n, relayWei: 50_000_000_000_000_000n, oracleAgeSlots: 100, claim: null };

test("nothing to do: no problems", () => assert.deepEqual(opsProblems(fine, t), []));

test("low balances are reported as categories", () =>
  assert.deepEqual(opsProblems({ ...fine, adminLamports: 1_500_000_000n, relayWei: 5_000_000_000_000_000n }, t), ["guardian_sol_low", "relay_eth_low"]));

test("without an EVM connection the relay balance is not checked", () => assert.deepEqual(opsProblems({ ...fine, relayWei: null }, t), []));

test("a stale oracle is reported", () => assert.deepEqual(opsProblems({ ...fine, oracleAgeSlots: 601 }, t), ["oracle_stale"]));

test("a claim under review past the limit, and a verified claim not delivered", () => {
  assert.deepEqual(opsProblems({ ...fine, claim: { status: "UNDER_REVIEW", secondsSinceAssertion: 1_801, delivered: false } }, t), ["claim_review_long"]);
  assert.deepEqual(opsProblems({ ...fine, claim: { status: "UNDER_REVIEW", secondsSinceAssertion: 600, delivered: false } }, t), []);
  assert.deepEqual(opsProblems({ ...fine, claim: { status: "APPROVED", secondsSinceAssertion: 2_701, delivered: false } }, t), ["claim_delivery_late"]);
  assert.deepEqual(opsProblems({ ...fine, claim: { status: "APPROVED", secondsSinceAssertion: 9_000, delivered: true } }, t), []);
});

test("the public messages contain no numbers", () => {
  for (const c of ["guardian_sol_low", "relay_eth_low", "oracle_stale", "claim_review_long", "claim_delivery_late", "figures_unavailable"] as const)
    assert.doesNotMatch(opsText(c), /\d/);
});
