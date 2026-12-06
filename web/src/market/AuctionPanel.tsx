// Before the opening, the chart region shows the opening auction instead of a chart (DESIGN.md 10.5). The market has
// no traded price yet: the mark is the deployment's placeholder, so plotting it would show a price nobody traded. The
// lead value is the indicative opening price from GET /auction, then the resting size on each side, then how the
// opening works. Every figure comes from the auction answer; nothing is estimated.
import { priceMillions, price, units } from "../lib/format";
import { useAuction } from "../network/queries";
import { Num } from "../ui/Num";
import { Failure, Skeleton } from "../ui/states";
import { Term } from "../ui/Tip";
import s from "./AuctionPanel.module.css";

export function AuctionPanel() {
  const auction = useAuction();
  const a = auction.data;
  const indicative = a?.indicativePrice ? BigInt(a.indicativePrice) : null;
  return (
    <div className={s.root}>
      <div className={s.lead}>
        <p className={s.label}>
          <Term definition="The price at which the resting bids and asks match the most size now. It changes as orders arrive. The operator opens the market at the auction price of that moment.">
            Indicative opening price
          </Term>
        </p>
        <p className={s.value} data-testid="indicative" title={indicative ? `${price(indicative)} ($m)` : undefined}>
          {!a ? auction.isError ? <span className={s.none}>Not available</span> : <Skeleton width="6ch" /> : indicative ? <Num>{priceMillions(indicative)}</Num> : <span className={s.none}>No price yet</span>}
        </p>
        <p className={s.sub}>
          {!a ? (auction.isError ? null : <Skeleton width="28ch" />) : indicative ? (
            <>
              <Num>{units(BigInt(a.matchedQty), "floor")}</Num> units of resting orders match at this price.
            </>
          ) : (
            "Bids and asks do not cross yet."
          )}
        </p>
      </div>

      {a ? (
        <dl className={s.facts}>
          <div>
            <dt>Bids resting</dt>
            <dd>
              <Num>{units(BigInt(a.bidQty), "floor")}</Num> units
            </dd>
          </div>
          <div>
            <dt>Asks resting</dt>
            <dd>
              <Num>{units(BigInt(a.askQty), "floor")}</Num> units
            </dd>
          </div>
        </dl>
      ) : auction.isError ? (
        <Failure title="Auction unavailable" error={auction.error} compact />
      ) : (
        <Skeleton width="min(32ch, 100%)" lines={2} />
      )}

      <div className={s.how}>
        <h3 className={s.howTitle}>How the opening works</h3>
        <ol className={s.steps}>
          <li>Traders rest limit orders. Nothing fills during the auction.</li>
          <li>The operator opens the market at the price that matches the most size.</li>
          <li>Trading starts at that price. Resting orders fill when another trader takes them.</li>
        </ol>
      </div>
    </div>
  );
}
