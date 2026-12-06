// Self-service transfer fees on a demo market. On a market of a fictional player, and only while the operator has
// turned the feature on (operator page; stored in the guardian's store), the guardian submits each proposal to UMA
// itself: the operator's EVM account posts the bond and pays the gas. Visitors can then try the whole path alone: UMA
// challenge period, Wormhole delivery, the walk. A fixing moves the mark for every position in the market.
//
// Limits keep the market usable and the operator's costs bounded:
// - one fee on its way at a time, and a cooldown after each fixing
// - a fee within a band around the market's own mark (no outside price is used)
// - at most `maxPerDay` submissions and `maxWeiPerDay` of EVM fees (measured from receipts) in any 24 hours
// - at most `maxOpenBonds` bonds outstanding (claims under review, also disputed ones waiting for UMA's vote)
// Anybody can still assert any fee on the contract directly; none of these limits applies to that (README).
import type { ClaimStatus } from "../sdk/api-types.ts";

export interface DemoTransferRules {
  minFactorBps: bigint; maxFactorBps: bigint; cooldownSeconds: number;
  maxPerDay: number; maxWeiPerDay: bigint; maxOpenBonds: number;
}
/** What the rules read of a claim (TransferClaim). */
export interface DemoClaim {
  status: ClaimStatus;
  history: { at: string; status: ClaimStatus }[];
  uma?: { disputed: boolean } | null;
  selfService?: { requestedAt: string };
  evmFees?: { at: string; wei: string }[];
}
export interface DemoUsage { submissions24h: number; weiSpent24h: bigint; openBonds: number }
export interface DemoTransferInput {
  /** The proposed fee in whole US dollars (equal to the price in E6 units) and the market's mark in E6 units. */
  fee: bigint; mark: bigint;
  opened: boolean;
  claims: DemoClaim[];
  /** A submission started by this rule that has not finished. */
  submitting: boolean;
  nowMs: number;
}

const DAY_MS = 86_400_000;
const usd = (e6: bigint) => `USD ${(Number(e6) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}m`;
const eth = (wei: bigint) => `${(Number(wei) / 1e18).toFixed(4)} ETH`;

/** Whether this market submits proposals by itself: the operator's switch, and a fictional player. */
export const autoSubmits = (enabled: boolean, fictional: boolean) => enabled && fictional;

/** The self-service usage of the last 24 hours, and the bonds still posted, from the stored claims. */
export function demoUsage(claims: DemoClaim[], nowMs: number): DemoUsage {
  const recent = (at: string) => nowMs - Date.parse(at) < DAY_MS;
  const own = claims.filter((c) => c.selfService);
  return {
    submissions24h: own.filter((c) => recent(c.selfService!.requestedAt)).length,
    weiSpent24h: own.flatMap((c) => c.evmFees ?? []).filter((f) => recent(f.at)).reduce((s, f) => s + BigInt(f.wei), 0n),
    openBonds: own.filter((c) => c.status === "UNDER_REVIEW").length,
  };
}

/** A fee is on its way when it waits for its challenge period, its delivery or its walk. A disputed claim waits for
 *  UMA's vote, which can take days: it holds a bond but does not block the next claim. */
const onItsWay = (c: DemoClaim) => (c.status === "UNDER_REVIEW" && !c.uma?.disputed) || c.status === "APPROVED" || c.status === "CARRYING";

/** Why a proposal cannot be submitted automatically now, or null. Only called when autoSubmits() holds. */
export function demoTransferProblem(i: DemoTransferInput, r: DemoTransferRules): string | null {
  if (!i.opened) return "the market has not opened yet";
  if (i.submitting || i.claims.some(onItsWay)) return "another transfer fee is on its way to this market; try again when it has finished";
  const u = demoUsage(i.claims, i.nowMs);
  if (u.submissions24h >= r.maxPerDay) return `the daily limit of ${r.maxPerDay} self-service fees is reached; try again later`;
  if (u.weiSpent24h >= r.maxWeiPerDay) return `the daily budget for network fees (${eth(r.maxWeiPerDay)}) is used; try again later`;
  if (u.openBonds >= r.maxOpenBonds) return `${u.openBonds} bonds are still posted on UMA (limit ${r.maxOpenBonds}); try again when a claim is settled`;
  const lastDone = Math.max(0, ...i.claims.flatMap((c) => c.history.filter((h) => h.status === "DONE").map((h) => Date.parse(h.at))));
  const wait = Math.ceil((lastDone + r.cooldownSeconds * 1000 - i.nowMs) / 1000);
  if (wait > 0) return `the last fixing finished recently; the next fee can be proposed in ${Math.ceil(wait / 60)} minutes`;
  const lo = (i.mark * r.minFactorBps) / 10_000n, hi = (i.mark * r.maxFactorBps) / 10_000n;
  if (i.fee < lo || i.fee > hi) return `on this demo market a fee must be between ${usd(lo)} and ${usd(hi)} (${Number(r.minFactorBps) / 10_000} to ${Number(r.maxFactorBps) / 10_000} times the mark)`;
  return null;
}
