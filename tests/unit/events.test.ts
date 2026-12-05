// Event sentences (GET /events message): exact, readable numbers; no raw E6 or ADL-index values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eventMessage, price, quantity } from "../../src/guardian/events.ts";

test("numbers in event sentences are written for people", () => {
  assert.equal(price("5000000"), "€5.00m");
  assert.equal(price("5001374"), "€5.001374m", "never rounded");
  assert.equal(quantity("1000000"), "1 unit");
  assert.equal(quantity("2500000000"), "2,500 units");
  assert.equal(eventMessage({ type: "oi_cap_changed", maxOi: "1" }), "New positions are disabled: the open-interest cap is 0.000001 units, the smallest value above zero. An empty market still accepts one position of that size.");
  assert.equal(eventMessage({ type: "market_opened", price: "5000000", matchedQty: "200000000" }), "The market opened at €5.00m; the opening auction matched 200 units.");
  assert.equal(eventMessage({ type: "adl", side: "short", closedQty: "40000000", indexBefore: "1000000000", indexAfter: "950000000" }),
    "Auto-deleveraging closed 40 units of the short side; every short position kept 95% of its size.");
  assert.equal(eventMessage({ type: "fixing", claimId: "c1", status: "PROPOSED", feeEur: "7500000" }), "Transfer claim c1 (fee €7,500,000) was proposed. It has no effect: only an assertion that UMA settles as true can move the mark.");
  assert.match(eventMessage({ type: "liquidation", owner: "o", portfolio: "p", qty: "100000000", qtyKind: "units", fee: "1000000", shortfall: "250000", markPrice: "5000000" }), /liquidation fee 1.00 test USDC, uncovered loss 0.25 test USDC/);
});
