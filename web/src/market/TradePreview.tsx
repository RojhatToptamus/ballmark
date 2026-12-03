// The simulated outcome of a take (SDK previewTake), shared by the ticket and the close dialog. Every number comes
// from the simulation of the transactions that would be sent.
import type { TradePreview } from "@ballmark/sdk";
import type { ReactNode } from "react";
import { percentBps, price, units, usdc } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { Num } from "../ui/Num";
import { Term } from "../ui/Tip";
import s from "./Ticket.module.css";

export function PreviewRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={s.row}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The simulated outcome of a market order. Every number comes from the simulation of the transactions. */
export function TradePreviewRows({ p, stale = false }: { p: TradePreview; stale?: boolean }) {
  const params = useNetwork().config.data?.market.params;
  const feeRate = params ? percentBps(params.tradeFeeBps) : "The trade fee";
  const impactRate = params ? percentBps(params.impactFeeBps) : "The rate";
  const spread = p.fees.spread;
  const after = p.after;
  return (
    <div className={s.preview} data-stale={stale} aria-busy={stale || undefined}>
      <dl className={s.rows}>
        <PreviewRow label="Fills">
          {p.fills.length} {p.fills.length === 1 ? "order" : "orders"}, <Num>{units(p.filledQty, "floor")}</Num>
          {/* What the request still asks for and no resting order covers. A close counts only what the position still has. */}
          {p.plan.unfilledQty > 0n && (
            <>
              {" "}
              of <Num>{units(p.filledQty + p.plan.unfilledQty, "floor")}</Num>
            </>
          )}{" "}
          units
        </PreviewRow>
        {p.averagePrice !== null && (
          <PreviewRow label="Average price (€m)">
            <Num>{price(p.averagePrice)}</Num>
          </PreviewRow>
        )}
        {p.worstAcceptablePrice !== null && (
          <PreviewRow
            label={
              <Term
                definition={`Orders that fill at the mark follow the mark. If an oracle update moves it before your transaction runs, they can fill up to ${percentBps(p.plan.slippageBps)} worse than this preview. The transaction fails rather than fill ${p.plan.request.side === "buy" ? "above" : "below"} this price.`}
              >
                {p.plan.request.side === "buy" ? "Highest price accepted (€m)" : "Lowest price accepted (€m)"}
              </Term>
            }
          >
            <Num>{price(p.worstAcceptablePrice)}</Num>
          </PreviewRow>
        )}
        <PreviewRow label={<Term definition={`${feeRate} of quantity × mark when a position opens or grows. Closing is free.`}>Trade fee</Term>}>
          <Num>{usdc(p.fees.trade)}</Num> USDC
        </PreviewRow>
        <PreviewRow
          label={
            <Term definition={`Charged to the side that pays the spread when its trade pushes the market's premium further from zero: ${impactRate} × open interest × mark × the growth of the premium.`}>
              Price-impact fee
            </Term>
          }
        >
          <Num>{usdc(p.fees.impact)}</Num> USDC
        </PreviewRow>
        <PreviewRow label={<Term definition="The difference between the fill prices and the mark, settled in cash with the makers. Positions are then valued at the mark.">Spread</Term>}>
          <Num>{usdc(spread < 0n ? -spread : spread)}</Num> USDC{spread > 0n ? " paid" : spread < 0n ? " received" : ""}
        </PreviewRow>
        {/* With several transactions each was simulated on the current state alone, so the values after are not known. */}
        {after && p.exact && (
          <>
            <PreviewRow label={<Term definition="Collateral locked by your position: 100% of its value at the mark (1x).">Initial margin after</Term>}>
              <Num>{usdc(after.initialMargin)}</Num> USDC
            </PreviewRow>
            <PreviewRow label={<Term definition="Collateral you could withdraw after this trade.">Withdrawable after</Term>}>
              <Num>{usdc(after.withdrawable, "floor")}</Num> USDC
            </PreviewRow>
            <PreviewRow label="Position after">
              {after.position ? (
                <>
                  {after.position.side === "long" ? "Long" : "Short"} <Num>{units(after.position.qty, "floor")}</Num> units
                </>
              ) : (
                "None"
              )}
            </PreviewRow>
          </>
        )}
      </dl>
      {p.plan.unfilledQty > 0n && <p className={s.hint}>Only part of the amount has resting orders within the trade band. The rest is not filled.</p>}
      {p.dropped.length > 0 && <p className={s.hint}>{p.dropped.length === 1 ? "One maker's order was" : `${p.dropped.length} makers' orders were`} skipped: the maker cannot fill now.</p>}
      {!p.exact && (
        <p className={s.hint}>
          This needs {p.plan.groups.length} transactions. Each was checked on the current state alone, so the position and balances after all of them
          are not shown. Later ones can still fail.
        </p>
      )}
    </div>
  );
}
