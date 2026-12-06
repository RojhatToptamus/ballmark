// Market state as the user should read it: a label, a tone, a one-line explanation, and whether new positions
// can be opened right now (with the reason when they cannot). Derived only from GET /state and the market's
// on-chain parameters.
import type { MarketView } from "@ballmark/sdk";
import type { MarketParams, MarketPhase, MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { integer, percentBps } from "./format";

export type Tone = "positive" | "neutral" | "caution" | "negative";

export interface MarketStatus {
  phase: MarketPhase;
  label: string;
  tone: Tone;
  /** One plain sentence for every state except a normal open market. */
  note: string | null;
  /** True when the last oracle update is older than the market's staleness limit. */
  stale: boolean;
  /** Null when new positions can be opened; otherwise the reason shown next to the disabled action. */
  openBlocked: string | null;
  /** Resting limit orders are personal and can be placed in every phase except a closed market. */
  ordersAllowed: boolean;
}

/** The TransferFeeOracle of the market created before Ballmark moved to US dollars: its claims state fees in euros. A
 *  market's feed accepts one contract for good, so that market's prices stay in millions of euros. */
const EUR_FEE_ORACLE = "0xbf73a0edd7495ad1df3d16909417a17039623233";
export const pricedInEur = (c: Pick<PublicConfig, "oracle">) => c.oracle?.transferFeeOracle.toLowerCase() === EUR_FEE_ORACLE;

export function marketStatus(s: MarketState, p: MarketParams): MarketStatus {
  const stale = s.oracleAgeSlots > p.maxStalenessSlots;
  const base = { phase: s.phase, stale, ordersAllowed: true };
  switch (s.phase) {
    case "PRE_OPENING":
      return {
        ...base, label: "Opening auction", tone: "neutral",
        note: "Orders can rest in the book. Trading starts when the operator opens the market at the auction price.",
        openBlocked: "Opens after the auction",
      };
    case "OPEN":
      return stale
        ? {
            ...base, label: "Paused", tone: "caution",
            note: `The oracle has not updated for ${integer(s.oracleAgeSlots)} slots. New positions and liquidations are rejected until it resumes; closing and withdrawing still work.`,
            openBlocked: "Paused: oracle stale",
          }
        : { ...base, label: "Open", tone: "positive", note: null, openBlocked: null };
    // The guardian emits FIXING_CARRYING only, for the walk: a fee on UMA or on its way to Solana leaves the market OPEN.
    // The other two phases come from guardians before the on-chain oracle and read as the walk.
    case "FIXING_UNDER_REVIEW":
    case "FIXING_APPROVED":
    case "FIXING_CARRYING":
      return {
        ...base, label: "Transfer fixing", tone: "caution",
        note: `A verified transfer fee is moving the mark to the official fee, at most ${percentBps(p.maxMoveBps)} per update. New positions are off.`,
        openBlocked: "New positions are off during a transfer fixing",
      };
    case "DEFICIT":
      return {
        ...base, label: "Deficit", tone: "negative",
        note: "A loss exceeded the losing side's collateral. New positions are rejected; the market will be wound down, winners paid from the losers' collateral, and the market reopened closed until a new opening auction.",
        openBlocked: "New positions are off in deficit mode",
      };
    case "WIND_DOWN":
      return {
        ...base, label: "Wind-down", tone: "negative",
        note: "The market is winding down. Remaining positions are closed at the mark after the exit window.",
        openBlocked: "New positions are off during the wind-down",
      };
    case "RESOLVED":
    case "TOMBSTONED":
      return { ...base, label: "Closed", tone: "neutral", note: "This market is closed.", openBlocked: "The market is closed", ordersAllowed: false };
    case "RETIRED":
      return { ...base, label: "Retired", tone: "neutral", note: "This test market is retired. New positions are off for good; you can still close your position and withdraw your collateral.", openBlocked: "New positions are off: the market is retired" };
  }
}

/**
 * About how many oracle updates the walk from `mark` to `target` takes: each step moves the mark by at most maxMoveBps
 * of the current mark. An estimate: the on-chain oracle rounds on its own, and premium left from earlier trades can
 * add a step. Null above `limit` steps.
 */
export function carrySteps(mark: bigint, target: bigint, maxMoveBps: number, limit = 10_000): number | null {
  let m = mark, n = 0;
  while (m !== target) {
    const lim = (m * BigInt(maxMoveBps)) / 10_000n;
    if (lim === 0n || ++n > limit) return null;
    m = target > m ? (target - m > lim ? m + lim : target) : m - target > lim ? m - lim : target;
  }
  return n;
}

/** Market status codes of the core: 1 wind-down, 2 resolved, 3 tombstoned (0 is active). */
const STATUS_PHASE: Record<number, MarketPhase> = { 1: "WIND_DOWN", 2: "RESOLVED", 3: "TOMBSTONED" };
const CHAIN_DECIDED: MarketPhase[] = ["WIND_DOWN", "RESOLVED", "TOMBSTONED", "DEFICIT"];

/**
 * The phase as far as the chain decides it, in the guardian's order of precedence: the market's status, then deficit
 * mode. Pre-opening and fixings depend on the guardian's own records, so the last phase it reported stays. A
 * wind-down that ended in Active was a deficit reset: the market stays closed until a new opening auction, so it
 * becomes PRE_OPENING. Deficit mode that ended without a wind-down was cleared by the core itself, so it becomes OPEN.
 */
export function chainPhase(last: MarketPhase, m: Pick<MarketView, "status" | "deficitMode">): MarketPhase {
  return STATUS_PHASE[m.status] ?? (m.deficitMode ? "DEFICIT" : last === "WIND_DOWN" ? "PRE_OPENING" : CHAIN_DECIDED.includes(last) ? "OPEN" : last);
}

/**
 * The last market state from the market service, with every value the market account holds replaced by its current
 * reading from the chain. Used while the service does not answer: the mark, the band, the oracle age (so a stale
 * oracle shows as paused), open interest, the ADL indices and the chain-decided phase stay current.
 */
export function withChain(s: MarketState, m: MarketView): MarketState {
  return {
    ...s,
    phase: chainPhase(s.phase, m),
    slot: Number(m.lastOracleSlot + m.oracleAgeSlots),
    markPrice: m.markPrice.toString(),
    band: { low: m.band.low.toString(), high: m.band.high.toString() },
    premiumE6: m.premiumE6.toString(),
    lastOracleSlot: Number(m.lastOracleSlot),
    oracleAgeSlots: Number(m.oracleAgeSlots),
    oiLong: m.oiLong.toString(),
    oiShort: m.oiShort.toString(),
    maxOi: m.maxOi.toString(),
    adlLong: m.adlLong.toString(),
    adlShort: m.adlShort.toString(),
    deficitMode: m.deficitMode,
  };
}
