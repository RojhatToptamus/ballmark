// Opening at the current mark: only a closed fictional market or a reopening after a deficit reset; the auction first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { atMarkProblem } from "../../src/guardian/opening-rules.ts";

const closed = { fictional: false, afterReset: false, opened: false, maxOi: 1n, crossingQty: 0n };

test("a closed market of a fictional player opens at its mark", () => assert.equal(atMarkProblem({ ...closed, fictional: true }), null));

test("a market that a deficit reset left closed reopens at its mark, fictional or not", () => {
  assert.equal(atMarkProblem({ ...closed, afterReset: true }), null);
  assert.equal(atMarkProblem({ ...closed, afterReset: true, fictional: true }), null);
});

test("a closed market of a real player without a deficit reset opens only through the auction", () =>
  assert.match(atMarkProblem(closed)!, /fictional player or to reopen after a deficit reset/));

test("never on an open market, by the guardian's record or by the chain's cap", () => {
  assert.match(atMarkProblem({ ...closed, fictional: true, opened: true })!, /market is open/);
  assert.match(atMarkProblem({ ...closed, afterReset: true, maxOi: 25_000_000_000n })!, /market is open/);
});

test("crossing orders always open through the auction", () => {
  assert.match(atMarkProblem({ ...closed, fictional: true, crossingQty: 1n })!, /auction price/);
  assert.match(atMarkProblem({ ...closed, afterReset: true, crossingQty: 5_000_000n })!, /auction price/);
});
