// Market events (GET /events): structured data plus one plain-English sentence, built in one place for the guardian
// and the indexer.
import type { MarketEvent } from "../sdk/api-types.ts";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventBody = DistributiveOmit<MarketEvent, "id" | "at" | "slot" | "signature" | "message">;

/** E6 integer string → decimal text without trailing zeros. */
export function units(x: string | bigint): string {
  const v = BigInt(x), neg = v < 0n, a = neg ? -v : v, frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / 1_000_000n}${frac ? `.${frac}` : ""}`;
}
const index = (x: string) => (Number(x) / 1e9).toFixed(6);

/** The sentence for an event; `guardian` events carry their own text. */
export function eventMessage(b: EventBody, text?: string): string {
  switch (b.type) {
    case "market_opened": return `The market opened at ${units(b.price)}; the opening auction matched ${units(b.matchedQty)} units.`;
    case "oi_cap_changed": return b.maxOi === "1" ? "New positions are disabled: the open-interest cap is 1 unit." : `The open-interest cap is now ${units(b.maxOi)} units.`;
    case "liquidation": return `A position of ${units(b.qty)} units was liquidated at the mark ${units(b.markPrice)}, liquidation fee ${units(b.fee)}${b.shortfall !== "0" ? `, uncovered loss ${units(b.shortfall)}` : ""}.`;
    case "adl": return `Auto-deleveraging closed ${units(b.closedQty)} units of the ${b.side} side; every ${b.side} position was scaled by the ADL index ${index(b.indexBefore)} → ${index(b.indexAfter)}.`;
    case "fixing": return {
      PROPOSED: `Transfer claim ${b.claimId} (fee EUR ${BigInt(b.feeEur).toLocaleString("en-US")}) was proposed. It has no effect until an administrator approves it.`,
      UNDER_REVIEW: `Transfer claim ${b.claimId} is under review; new positions are disabled.`,
      APPROVED: `Transfer claim ${b.claimId} was approved; the mark will be carried to ${units(b.feeEur)}.`,
      CARRYING: `The mark is being carried to the transfer fee ${units(b.feeEur)}.`,
      DONE: `The mark reached the transfer fee ${units(b.feeEur)}; the market is open again.`,
      REJECTED: `Transfer claim ${b.claimId} was rejected.`,
    }[b.status];
    case "deficit": return {
      started: "The market entered deficit mode; the guardian started the wind-down.",
      wind_down: "Wind-down: the remaining positions are being closed at the mark.",
      reset_done: "The deficit reset is finished; the market is open again without positions.",
    }[b.stage];
    case "guardian": return text ?? "";
  }
}
