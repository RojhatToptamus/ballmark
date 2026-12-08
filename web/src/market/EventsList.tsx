// What happened to the market as a whole (GET /events): the opening, cap changes, liquidations, auto-deleveraging,
// transfer fixings and deficit mode, in sentences built from the structured fields, with a title and links.
import type { MarketEvent } from "@ballmark/sdk/api-types";
import { Link } from "react-router";
import { useNow } from "../hooks/useNow";
import type { ReactNode } from "react";
import { ago, DASH, fullTime, percentE6, shortAddress, units, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { claimPath } from "../lib/transfer";
import { useCurrentMarket } from "../markets/MarketSelect";
import { useNetwork } from "../network/NetworkProvider";
import { useEvents } from "../network/queries";
import { Price, Num } from "../ui/Num";
import { Empty, Failure, Loading, Stale } from "../ui/states";
import { Term } from "../ui/Tip";
import { RAW_BASIS } from "./rawBasis";
import { ListMore } from "./ListMore";
import a from "./ActivityList.module.css";
import t from "./table.module.css";

const qty = (v: string) => units(BigInt(v), "floor");

/**
 * The sentence for an event, built here from its structured fields with the app's formatters. Operator notices carry
 * their own text. The open-interest cap of one raw unit is how the chain turns new positions off.
 */
function sentence(e: MarketEvent): ReactNode {
  switch (e.type) {
    case "market_opened":
      return <>The market opened at <Price value={BigInt(e.price)} />. The opening auction matched <Num>{qty(e.matchedQty)}</Num> units.</>;
    case "oi_cap_changed":
      return e.maxOi === "1" ? "New positions turned off: the open-interest cap is at its minimum of 0.000001 units." : <>Open-interest cap set to <Num>{qty(e.maxOi)}</Num> units.</>;
    case "liquidation":
      return (
        <>
          {e.qtyKind === "raw" ? (
            <>
              A position with a <Term definition={RAW_BASIS}>raw basis</Term> of <Num>{qty(e.qty)}</Num>
            </>
          ) : (
            <>
              A position of <Num>{qty(e.qty)}</Num> units
            </>
          )}{" "}
          was liquidated at the mark of <Price value={BigInt(e.markPrice)} />. Liquidation fee <Num>{usdc(BigInt(e.fee))}</Num> USDC
          {e.shortfall !== "0" && <>, uncovered loss <Num>{usdc(BigInt(e.shortfall))}</Num> USDC</>}.
        </>
      );
    case "adl": {
      const kept = BigInt(e.indexBefore) > 0n ? (BigInt(e.indexAfter) * 1_000_000n) / BigInt(e.indexBefore) : 0n;
      return (
        <>
          Auto-deleveraging closed <Num>{qty(e.closedQty)}</Num> units of the {e.side} side. Every {e.side} position is now <Num>{percentE6(kept)}</Num> of its size before.
        </>
      );
    }
    case "fixing": {
      const fee = <Price value={BigInt(e.feeUsd)} />;
      switch (e.status) {
        case "PROPOSED": return <>Transfer of {fee} proposed. It has no effect: only a fee that UMA settles as true moves the mark.</>;
        case "UNDER_REVIEW": return <>Transfer of {fee} asserted on UMA. It can be disputed there; the market trades as usual.</>;
        case "APPROVED": return <>UMA settled the transfer of {fee} as true. The fee is on its way to the market.</>;
        case "CARRYING": return <>New positions are off while the mark moves to the verified transfer fee of {fee}.</>;
        case "DONE": return <>The mark reached the transfer fee of {fee}.</>;
        case "REJECTED": return <>Transfer of {fee} rejected.</>;
      }
      return null;
    }
    case "deficit":
      return {
        started: "The market entered deficit mode. The guardian, the operator's service, started the wind-down.",
        wind_down: "Wind-down: the remaining positions are being closed at the mark.",
        reset_done: "The deficit reset is finished. The market has no positions and stays closed until a new opening auction.",
      }[e.stage];
    case "guardian":
      return e.message;
  }
}

function title(e: MarketEvent): string {
  switch (e.type) {
    case "market_opened": return "Market opened";
    case "oi_cap_changed": return "Open-interest cap";
    case "liquidation": return "Liquidation";
    case "adl": return "Auto-deleveraging";
    case "fixing": return "Transfer fixing";
    case "deficit": return "Deficit mode";
    case "guardian": return e.level === "warning" ? "Operator warning" : "Operator notice";
  }
}

export function EventsList() {
  const events = useEvents();
  const { network, config } = useNetwork();
  const market = useCurrentMarket();
  const now = useNow(5_000);
  if (!events.data) return events.isError ? <Failure title="Market events unavailable" error={events.error} /> : <Loading />;
  const items = events.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <Empty title="No market events yet">The opening, liquidations, auto-deleveraging and transfer fixings appear here.</Empty>;
  return (
    <>
      <Stale error={events.isError ? events.error : null} />
      <div className={t.scroll}>
        <table role="table" className={`${t.table} ${t.stack}`}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col" className={t.time}>Time</th>
              <th role="columnheader" scope="col" className={a.colEvent}>Event</th>
              <th role="columnheader" scope="col">Details</th>
              <th role="columnheader" scope="col" className={`${t.num} ${a.colTx}`}>Transaction</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {items.map((e) => {
              const at = Date.parse(e.at);
              const link = e.signature ? explorerUrl("tx", e.signature, network, config.data?.rpcUrl) : null;
              return (
                <tr role="row" key={e.id}>
                  <td role="cell" data-label="Time">
                    <time dateTime={e.at} title={fullTime(at)}>
                      {ago(at, now)}
                    </time>
                  </td>
                  <td role="cell" data-label="Event" className={t.strong}>{title(e)}</td>
                  <td role="cell" data-label="Details" className={t.muted}>
                    {sentence(e)}
                    {e.type === "fixing" && market && (
                      <>
                        {" "}
                        <Link to={claimPath(market, e.claimId)}>View transfer</Link>
                      </>
                    )}
                    {e.type === "liquidation" && <span className={t.sub}>Wallet {shortAddress(e.owner)}</span>}
                  </td>
                  <td role="cell" data-label="Transaction" className={t.num}>
                    {e.signature ? (
                      link ? (
                        <a href={link} target="_blank" rel="noopener noreferrer">
                          {shortAddress(e.signature)}
                        </a>
                      ) : (
                        shortAddress(e.signature)
                      )
                    ) : (
                      DASH
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ListMore query={events} />
    </>
  );
}
