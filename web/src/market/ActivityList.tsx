// The wallet's own history from the indexer (GET /accounts/:owner/activity), each entry with its transaction.
import type { Activity } from "@ballmark/sdk/api-types";
import { useWallet } from "@solana/wallet-adapter-react";
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, DASH, fullTime, price, shortAddress, units, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useActivity } from "../network/queries";
import { Num } from "../ui/Num";
import { Empty, Failure, Skeleton } from "../ui/states";
import { ConnectFirst } from "./ConnectFirst";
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

function activityDetail(a: Activity): string {
  switch (a.type) {
    case "account_created":
      return `Portfolio ${shortAddress(a.portfolio)}`;
    case "faucet":
      return `${usdc(BigInt(a.usdc))} test USDC`;
    case "deposit":
    case "withdraw":
      return `${usdc(BigInt(a.amount))} USDC`;
    case "order_placed":
      return `${a.side === "bid" ? "Buy" : "Sell"} ${units(BigInt(a.qty))} units at ${price(BigInt(a.price))}`;
    case "order_cancelled":
      return a.index === null ? "All orders" : `Slot ${a.index + 1} of 8`;
    case "trade":
      return `${a.side === "buy" ? "Bought" : "Sold"} ${units(BigInt(a.qty))} units at ${price(BigInt(a.price))}`;
    case "liquidation":
      return `${units(BigInt(a.qty))} units at mark ${price(BigInt(a.markPrice))}, fee ${usdc(BigInt(a.fee))} USDC`;
    case "adl":
      return `${a.side === "long" ? "Long" : "Short"} reduced from ${units(BigInt(a.qtyBefore))} to ${units(BigInt(a.qtyAfter))} units`;
    case "force_close":
      return `${units(BigInt(a.qty))} units at mark ${price(BigInt(a.markPrice))}`;
  }
}

export function ActivityList() {
  const { publicKey } = useWallet();
  const activity = useActivity(publicKey);
  const { network, config } = useNetwork();
  const now = useNow(5_000);
  if (!publicKey) return <ConnectFirst what="your activity" />;
  if (!activity.data) return activity.isError ? <Failure title="Activity unavailable">{describeFailure(activity.error)}</Failure> : <Skeleton width="100%" height={40} />;
  if (activity.data.items.length === 0) return <Empty title="No activity yet">Deposits, trades and withdrawals of this wallet appear here with their transactions.</Empty>;
  return (
    <div className={t.scroll}>
      <table className={t.table}>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Event</th>
            <th scope="col">Details</th>
            <th scope="col" className={t.num}>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {activity.data.items.map((a) => {
            const link = a.signature ? explorerUrl("tx", a.signature, network, config.data?.rpcUrl) : null;
            return (
              <tr key={a.id}>
                <td>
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
                <td>{activityLabel[a.type]}</td>
                <td>{activityDetail(a)}</td>
                <td className={t.num}>{a.signature ? link ? <a href={link} target="_blank" rel="noopener noreferrer">{shortAddress(a.signature)}</a> : shortAddress(a.signature) : DASH}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
