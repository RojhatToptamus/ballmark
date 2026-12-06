// Self-service transfer fees on a demo market. On a market of a fictional player, with AUTO_SUBMIT_PROPOSALS=1, the
// guardian submits each proposal to UMA itself (the operator's EVM account posts the bond), so that visitors can try
// the whole path alone: UMA challenge period, Wormhole delivery, the walk. Limits keep the market usable for the next
// visitor: one fee on its way at a time, a cooldown after each fixing, and a fee within a band around the market's own
// mark (no outside price is used). Anybody can still assert any fee on the contract directly.
import type { ClaimStatus } from "../sdk/api-types.ts";

export interface DemoTransferRules { enabled: boolean; minFactorBps: bigint; maxFactorBps: bigint; cooldownSeconds: number }
export interface DemoTransferInput {
  /** The proposed fee in whole euros (equal to the price in E6 units) and the market's mark in E6 units. */
  fee: bigint; mark: bigint;
  opened: boolean; fictional: boolean;
  /** Every claim with its status and history (time of each status change). */
  claims: { status: ClaimStatus; history: { at: string; status: ClaimStatus }[] }[];
  /** A submission started by this rule that has not finished. */
  submitting: boolean;
  nowMs: number;
}

const ON_ITS_WAY: ClaimStatus[] = ["UNDER_REVIEW", "APPROVED", "CARRYING"];
const eur = (e6: bigint) => `EUR ${(Number(e6) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}m`;

/** Whether this market submits proposals by itself. */
export const autoSubmits = (r: DemoTransferRules, fictional: boolean) => r.enabled && fictional;

/** Why a proposal cannot be submitted automatically now, or null. Only called when autoSubmits() holds. */
export function demoTransferProblem(i: DemoTransferInput, r: DemoTransferRules): string | null {
  if (!i.opened) return "the market has not opened yet";
  if (i.submitting || i.claims.some((c) => ON_ITS_WAY.includes(c.status))) return "another transfer fee is on its way to this market; try again when it has finished";
  const lastDone = Math.max(0, ...i.claims.flatMap((c) => c.history.filter((h) => h.status === "DONE").map((h) => Date.parse(h.at))));
  const wait = Math.ceil((lastDone + r.cooldownSeconds * 1000 - i.nowMs) / 1000);
  if (wait > 0) return `the last fixing finished recently; the next fee can be proposed in ${Math.ceil(wait / 60)} minutes`;
  const lo = (i.mark * r.minFactorBps) / 10_000n, hi = (i.mark * r.maxFactorBps) / 10_000n;
  if (i.fee < lo || i.fee > hi) return `on this demo market a fee must be between ${eur(lo)} and ${eur(hi)} (${Number(r.minFactorBps) / 10_000} to ${Number(r.maxFactorBps) / 10_000} times the mark)`;
  return null;
}
