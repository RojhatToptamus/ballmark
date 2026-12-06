// Operations health (GET /health/ops): what the operator must act on before the market stops working. The uptime
// check alerts on the HTTP status alone: 200 while nothing needs attention, 503 with the problems otherwise.
// GET /health (the guardian's own liveness, used by deployments) is separate and does not depend on these figures.
import type { ClaimStatus } from "../sdk/api-types.ts";

export interface OpsInput {
  /** Lamports of the admin key, which pays cranks, keeper transactions and faucet SOL. */
  adminLamports: bigint;
  /** Wei of the relay's EVM account (gas and bonds); null without an EVM connection. */
  relayWei: bigint | null;
  oracleAgeSlots: number;
  /** The claim that is furthest along, with the seconds since its assertion (null: no assertion yet). */
  claim: { id: string; status: ClaimStatus; secondsSinceAssertion: number | null; delivered: boolean } | null;
}
export interface OpsThresholds { minAdminLamports: bigint; minRelayWei: bigint; maxOracleAgeSlots: number; maxReviewSeconds: number; maxDeliverySeconds: number }

const sol = (l: bigint) => (Number(l) / 1e9).toFixed(3), eth = (w: bigint) => (Number(w) / 1e18).toFixed(4);

/** The problems an operator must act on, in plain words; empty when there are none. */
export function opsProblems(i: OpsInput, t: OpsThresholds): string[] {
  const out: string[] = [];
  if (i.adminLamports < t.minAdminLamports) out.push(`admin key holds ${sol(i.adminLamports)} SOL, below ${sol(t.minAdminLamports)} SOL`);
  if (i.relayWei !== null && i.relayWei < t.minRelayWei) out.push(`relay account holds ${eth(i.relayWei)} ETH, below ${eth(t.minRelayWei)} ETH`);
  if (i.oracleAgeSlots > t.maxOracleAgeSlots) out.push(`no oracle update for ${i.oracleAgeSlots} slots (limit ${t.maxOracleAgeSlots})`);
  const c = i.claim;
  if (c?.secondsSinceAssertion != null) {
    if (c.status === "UNDER_REVIEW" && c.secondsSinceAssertion > t.maxReviewSeconds)
      out.push(`transfer claim ${c.id} is under review for ${Math.round(c.secondsSinceAssertion / 60)} minutes (disputed, or not settled)`);
    if (c.status === "APPROVED" && !c.delivered && c.secondsSinceAssertion > t.maxReviewSeconds + t.maxDeliverySeconds)
      out.push(`transfer claim ${c.id} is verified but not delivered to the market`);
  }
  return out;
}
