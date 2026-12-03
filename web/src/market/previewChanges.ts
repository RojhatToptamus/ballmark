// What the user signs must be what the preview showed. Before signing, the trade is previewed again on the current
// chain state; any difference in what the user would get or pay stops the submission and is named.
import type { TradePreview } from "@ballmark/sdk";

type Position = NonNullable<NonNullable<TradePreview["after"]>["position"]>;
const samePosition = (a: Position | null | undefined, b: Position | null | undefined) => (a ?? null) === (b ?? null) || (!!a && !!b && a.side === b.side && a.qty === b.qty);

/** The differences between the preview the user saw and a fresh one, in words; empty when nothing changed. */
export function previewChanges(shown: TradePreview, fresh: TradePreview): string[] {
  if (fresh.failure) return ["the trade can no longer execute"];
  const out: string[] = [];
  if (fresh.filledQty !== shown.filledQty) out.push("the quantity that fills");
  if (fresh.averagePrice !== shown.averagePrice) out.push("the average price");
  if (fresh.fees.trade !== shown.fees.trade || fresh.fees.impact !== shown.fees.impact || fresh.fees.spread !== shown.fees.spread) out.push("the fees");
  if (!samePosition(fresh.after?.position, shown.after?.position)) out.push("the position after the trade");
  if (fresh.after?.withdrawable !== shown.after?.withdrawable) out.push("the withdrawable amount after the trade");
  if (fresh.plan.groups.length !== shown.plan.groups.length) out.push("the number of transactions");
  return out;
}

/** "the average price and the fees" */
export function listText(items: string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
