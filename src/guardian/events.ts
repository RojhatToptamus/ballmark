// Market events (GET /events): structured data plus one plain-English sentence, built in one place for the guardian
// and the indexer.
import type { MarketEvent } from "../sdk/api-types.ts";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventBody = DistributiveOmit<MarketEvent, "id" | "at" | "slot" | "signature" | "message">;

/** E6 integer string → decimal text without trailing zeros, with thousands separators: 2500000000 → "2,500". */
export function units(x: string | bigint, minDecimals = 0): string {
  const v = BigInt(x), neg = v < 0n, a = neg ? -v : v;
  let frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  while (frac.length < minDecimals) frac += "0";
  return `${neg ? "-" : ""}${(a / 1_000_000n).toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}
/** A quantity of contract units: "1 unit", "2,500 units", "0.000001 units". */
export const quantity = (x: string | bigint) => `${units(x)} ${BigInt(x) === 1_000_000n ? "unit" : "units"}`;
/** A price (E6, 1.000000 = USD 1 million) as the app writes it: "$10.00m", "$5.001374m". Never rounded. */
export const price = (x: string | bigint) => `$${units(x, 2)}m`;
/** A transfer fee in whole US dollars: "$7,500,000". */
export const dollars = (x: string | bigint) => `$${BigInt(x).toLocaleString("en-US")}`;
/** An amount of test USDC (E6): "12.50 test USDC". */
export const usdc = (x: string | bigint) => `${units(x, 2)} test USDC`;
/** Share that remains after an ADL index step, as a percentage: 1e9 → 0.95e9 is "95%". */
function remaining(before: string, after: string): string {
  const bp = (BigInt(after) * 1_000_000n) / BigInt(before); // millionths of the whole
  return `${units(bp * 100n)}%`;
}

/** The sentence for an event; `text` replaces it (`guardian` events always carry their own). Numbers are written for people: units,
 *  prices in USD millions and fees in whole US dollars, never raw E6 or ADL-index values. */
export function eventMessage(b: EventBody, text?: string): string {
  if (text !== undefined) return text;
  switch (b.type) {
    case "market_opened": return b.matchedQty === "0"
      ? `The operator opened the market at its current mark, ${price(b.price)}. No resting orders crossed.`
      : `The market opened at ${price(b.price)}; the opening auction matched ${quantity(b.matchedQty)}.`;
    case "oi_cap_changed": return b.maxOi === "1"
      ? "New positions are disabled: the open-interest cap is 0.000001 units, the smallest value above zero. An empty market still accepts one position of that size."
      : `The open-interest cap is now ${quantity(b.maxOi)}.`;
    case "liquidation": return `A position of ${quantity(b.qty)} was liquidated at the mark ${price(b.markPrice)}; liquidation fee ${usdc(b.fee)}${b.shortfall !== "0" ? `, uncovered loss ${usdc(b.shortfall)}` : ""}.`;
    case "adl": return `Auto-deleveraging closed ${quantity(b.closedQty)} of the ${b.side} side; every ${b.side} position kept ${remaining(b.indexBefore, b.indexAfter)} of its size.`;
    case "fixing": return {
      PROPOSED: `Transfer claim ${b.claimId} (fee ${dollars(b.feeUsd)}) was proposed. It has no effect: only an assertion that UMA settles as true can move the mark.`,
      UNDER_REVIEW: `Transfer claim ${b.claimId} (fee ${dollars(b.feeUsd)}) is asserted on UMA and can be disputed there. The market trades as usual.`,
      APPROVED: `UMA settled transfer claim ${b.claimId} as true; the fee of ${dollars(b.feeUsd)} is on its way to the market through Wormhole.`,
      CARRYING: `New positions are disabled while the mark is carried to the verified transfer fee of ${dollars(b.feeUsd)} (${price(b.feeUsd)}).`,
      DONE: `The mark reached the transfer fee of ${dollars(b.feeUsd)} (${price(b.feeUsd)}).`,
      REJECTED: `Transfer claim ${b.claimId} was rejected. It has no effect.`,
    }[b.status];
    case "deficit": return {
      started: "The market entered deficit mode; the guardian started the wind-down.",
      wind_down: "Wind-down: the remaining positions are being closed at the mark.",
      reset_done: "The deficit reset is finished. The market has no positions and stays closed until a new opening auction.",
    }[b.stage];
    case "guardian": return text ?? "";
  }
}
