// Operations health (GET /health/ops): what the operator must act on before the market stops working. The uptime
// check alerts on the HTTP status alone: 200 while nothing needs attention, 503 otherwise. The route is public, so it
// names problem categories only: no amounts, addresses or claim identifiers.
// GET /health (the guardian's own liveness, used by deployments) is separate and does not depend on these figures.
import type { ClaimStatus, OpsProblem } from "../sdk/api-types.ts";

export interface OpsInput {
  /** Lamports of the admin key, which pays cranks, keeper transactions and faucet SOL. */
  adminLamports: bigint;
  /** Wei of the relay's EVM account (gas and bonds); null without an EVM connection. */
  relayWei: bigint | null;
  oracleAgeSlots: number;
  /** The claim that is furthest along, with the seconds since its assertion (null: no assertion yet). */
  claim: { status: ClaimStatus; secondsSinceAssertion: number | null; delivered: boolean } | null;
}
export interface OpsThresholds { minAdminLamports: bigint; minRelayWei: bigint; maxOracleAgeSlots: number; maxReviewSeconds: number; maxDeliverySeconds: number }

const TEXT: Record<OpsProblem, string> = {
  guardian_sol_low: "The guardian's SOL balance is below its alert level.",
  relay_eth_low: "The relay's ETH balance is below its alert level.",
  oracle_stale: "The oracle has not been updated within its alert time.",
  claim_review_long: "A transfer claim has been under review longer than its alert time.",
  claim_delivery_late: "A verified transfer fee has not reached the market within its alert time.",
  figures_unavailable: "The operations figures could not be read.",
};
export const opsText = (p: OpsProblem) => TEXT[p];

/** The problem categories an operator must act on; empty when there are none. */
export function opsProblems(i: OpsInput, t: OpsThresholds): OpsProblem[] {
  const out: OpsProblem[] = [];
  if (i.adminLamports < t.minAdminLamports) out.push("guardian_sol_low");
  if (i.relayWei !== null && i.relayWei < t.minRelayWei) out.push("relay_eth_low");
  if (i.oracleAgeSlots > t.maxOracleAgeSlots) out.push("oracle_stale");
  const c = i.claim;
  if (c?.secondsSinceAssertion != null) {
    if (c.status === "UNDER_REVIEW" && c.secondsSinceAssertion > t.maxReviewSeconds) out.push("claim_review_long");
    if (c.status === "APPROVED" && !c.delivered && c.secondsSinceAssertion > t.maxReviewSeconds + t.maxDeliverySeconds) out.push("claim_delivery_late");
  }
  return out;
}
