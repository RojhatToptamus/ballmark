// What happened to the market as a whole (GET /events): the opening, cap changes, liquidations, auto-deleveraging,
// transfer fixings and deficit mode. The guardian writes each event's sentence; the list adds a title and links.
import type { MarketEvent } from "@ballmark/sdk/api-types";
import { Link } from "react-router";
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, DASH, fullTime, shortAddress } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useEvents } from "../network/queries";
import { Num } from "../ui/Num";
import { Delayed, Empty, Failure, Skeleton } from "../ui/states";
import { ListMore } from "./ListMore";
import t from "./table.module.css";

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
  const now = useNow(5_000);
  if (!events.data) return events.isError ? <Failure title="Market events unavailable">{describeFailure(events.error)}</Failure> : <Skeleton width="100%" height={40} />;
  const items = events.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <Empty title="No market events yet">The opening, liquidations, auto-deleveraging and transfer fixings appear here.</Empty>;
  return (
    <>
      {events.isError && <Delayed>Not updated: {describeFailure(events.error)}</Delayed>}
      <div className={t.scroll}>
        <table role="table" className={`${t.table} ${t.stack}`}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">Time</th>
              <th role="columnheader" scope="col">Event</th>
              <th role="columnheader" scope="col">Details</th>
              <th role="columnheader" scope="col" className={t.num}>Transaction</th>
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
                      <Num>{ago(at, now)}</Num>
                    </time>
                  </td>
                  <td role="cell" data-label="Event">{title(e)}</td>
                  <td role="cell" data-label="Details" className={t.wrap}>
                    {e.message}
                    {e.type === "fixing" && (
                      <>
                        {" "}
                        <Link to={`/transfers/${encodeURIComponent(e.claimId)}`}>View transfer</Link>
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
