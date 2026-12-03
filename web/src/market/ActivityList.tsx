// The wallet's own history from the indexer (GET /accounts/:owner/activity), each entry with its transaction.
// Fees are shown only when the indexer derived them exactly; otherwise a dash and the reason, never an estimate.
import type { Activity } from "@ballmark/sdk/api-types";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ReactNode } from "react";
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, DASH, fullTime, shortAddress, units, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useActivity } from "../network/queries";
import { Eur, Num } from "../ui/Num";
import { Delayed, Empty, Failure, Skeleton } from "../ui/states";
import { InfoTip, Term } from "../ui/Tip";
import { ConnectFirst } from "./ConnectFirst";
import { ListMore } from "./ListMore";
import { RAW_BASIS } from "./rawBasis";
import t from "./table.module.css";

const activityLabel: Record<Activity["type"], string> = {
  account_created: "Trading account created",
  faucet: "Test funds received",
  deposit: "Deposit",
  withdraw: "Withdrawal",
  order_placed: "Order placed",
  order_cancelled: "Order cancelled",
  trade: "Trade",
  liquidation: "Liquidation",
  adl: "Auto-deleveraging",
  force_close: "Closed by wind-down",
};

export const FEES_UNKNOWN =
  "This fill paid a spread, so its price-impact fee cannot be derived exactly from the chain. Ballmark does not estimate it.";

/** Fees of an indexed fill, or a dash with the reason when the indexer could not derive them exactly. */
export function Fees({ fees }: { fees: { trade: string; impact: string } | null }) {
  if (!fees)
    return (
      <>
        Fees {DASH} <InfoTip label="Why the fees are not shown">{FEES_UNKNOWN}</InfoTip>
      </>
    );
  return (
    <>
      Fee <Num>{usdc(BigInt(fees.trade))}</Num>, impact fee <Num>{usdc(BigInt(fees.impact))}</Num> USDC
    </>
  );
}

function activityDetail(a: Activity): ReactNode {
  switch (a.type) {
    case "account_created":
      return `Portfolio ${shortAddress(a.portfolio)}`;
    case "faucet":
      return <><Num>{usdc(BigInt(a.usdc))}</Num> test USDC</>;
    case "deposit":
    case "withdraw":
      return <><Num>{usdc(BigInt(a.amount))}</Num> USDC</>;
    case "order_placed":
      return <>{a.side === "bid" ? "Buy" : "Sell"} <Num>{units(BigInt(a.qty), "floor")}</Num> units at <Eur value={BigInt(a.price)} /></>;
    case "order_cancelled":
      return a.index === null ? "All orders" : `Slot ${a.index + 1} of 8`;
    case "trade":
      return (
        <>
          {a.side === "buy" ? "Bought" : "Sold"} <Num>{units(BigInt(a.qty), "floor")}</Num> units at <Eur value={BigInt(a.price)} />
          {a.role === "maker" ? " (your order)" : ""}
          <span className={t.sub}>
            <Fees fees={a.fees} />
          </span>
        </>
      );
    case "liquidation":
      // qtyKind "raw": the size is the raw basis closed, before the ADL index, because the size in units is not known.
      return (
        <>
          {a.qtyKind === "raw" ? (
            <>
              <Term definition={RAW_BASIS}>Raw basis</Term> <Num>{units(BigInt(a.qty), "floor")}</Num>
            </>
          ) : (
            <>
              <Num>{units(BigInt(a.qty), "floor")}</Num> units
            </>
          )}{" "}
          at mark <Eur value={BigInt(a.markPrice)} />, fee <Num>{usdc(BigInt(a.fee))}</Num> USDC
        </>
      );
    case "adl":
      return <>{a.side === "long" ? "Long" : "Short"} reduced from <Num>{units(BigInt(a.qtyBefore), "floor")}</Num> to <Num>{units(BigInt(a.qtyAfter), "floor")}</Num> units</>;
    case "force_close":
      return <><Num>{units(BigInt(a.qty), "floor")}</Num> units at mark <Eur value={BigInt(a.markPrice)} /></>;
  }
}

export function ActivityList() {
  const { publicKey } = useWallet();
  const activity = useActivity(publicKey);
  const { network, config } = useNetwork();
  const now = useNow(5_000);
  if (!publicKey) return <ConnectFirst what="your activity" />;
  if (!activity.data) return activity.isError ? <Failure title="Activity unavailable">{describeFailure(activity.error)}</Failure> : <Skeleton width="100%" height={40} />;
  const items = activity.data.pages.flatMap((p) => p.items);
  // With every page loaded and no account creation in it, the indexer did not see the start of this wallet.
  const incomplete = !activity.hasNextPage && !items.some((a) => a.type === "account_created");
  const notes = (
    <p className={t.caption}>
      {incomplete && items.length > 0 && "Older activity is not available: the indexer started later, and the network keeps only recent transactions. "}
      Auto-deleveraging is listed only when the operator's keeper sent the liquidation that caused it. Your position on chain is always current.
    </p>
  );
  if (items.length === 0)
    return (
      <>
        <Empty title="No activity yet">Deposits, trades and withdrawals of this wallet appear here with their transactions.</Empty>
        {notes}
      </>
    );
  return (
    <>
      {activity.isError && <Delayed>Not updated: {describeFailure(activity.error)}</Delayed>}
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
            {items.map((a) => {
              const link = a.signature ? explorerUrl("tx", a.signature, network, config.data?.rpcUrl) : null;
              return (
                <tr role="row" key={a.id}>
                  <td role="cell" data-label="Time">
                    {a.blockTime ? (
                      <time title={fullTime(a.blockTime * 1000)}>
                        <Num>{ago(a.blockTime * 1000, now)}</Num>
                      </time>
                    ) : (
                      <>
                        Slot <Num>{String(a.slot)}</Num>
                      </>
                    )}
                  </td>
                  <td role="cell" data-label="Event">{activityLabel[a.type]}</td>
                  <td role="cell" data-label="Details" className={t.prose}>
                    {activityDetail(a)}
                  </td>
                  <td role="cell" data-label="Transaction" className={t.num}>
                    {a.signature ? (
                      link ? (
                        <a href={link} target="_blank" rel="noopener noreferrer">
                          {shortAddress(a.signature)}
                        </a>
                      ) : (
                        shortAddress(a.signature)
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
      <ListMore query={activity} />
      {notes}
    </>
  );
}
