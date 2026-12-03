// The take that closes a whole position. After auto-deleveraging, the core removes raw basis rounded up on every fill,
// so the close cap shrinks faster than the closed quantity: a close over several orders planned with the plain close
// quantity leaves the other side open by a raw unit or more. The SDK's planClose caps the fills in sequence, with the
// position's raw basis and the market's open interest and raw basis of each side.
//
// previewTake plans with planTake, so the close is previewed as a take of the quantity that planClose fills. planClose
// keeps whole orders and then at most one partial fill, in planTake's order, so planTake plans the same fills for that
// quantity. The simulation of the preview still decides what is shown and sent.
import { type ChainConfig, marketView, planClose, type PositionView, type RestingOrder, type TakeRequest } from "@ballmark/sdk";
import type { Connection, PublicKey } from "@solana/web3.js";

export interface CloseRequest {
  request: TakeRequest;
  /** What the close would fill with enough resting orders: the planned fills plus the close cap left after them. */
  closable: bigint;
}

export async function closeRequest(conn: Connection, chain: ChainConfig, owner: PublicKey, position: PositionView, orders: RestingOrder[]): Promise<CloseRequest> {
  const { context, value } = await conn.getAccountInfoAndContext(chain.market, "confirmed");
  if (!value) throw new Error("The market account was not found.");
  const slot = BigInt(context.slot);
  const market = marketView(chain.market, value.data, slot);
  const plan = planClose(orders, position, { ...market, slot }, { excludeOwner: owner });
  const side = position.side === "long" ? "sell" : "buy";
  // With no eligible order the plan is empty; the preview of the full close quantity then says that nothing fills.
  const qty = plan.filledQty > 0n ? plan.filledQty : position.closeQty;
  return { request: { side, qty, reduce: true, excludeOwner: owner }, closable: plan.filledQty + plan.unfilledQty };
}
