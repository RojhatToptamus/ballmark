// The wallet's own history from the indexer (GET /accounts/:owner/activity), newest first and grouped by day. Each
// row: what happened, the details, the collateral it moved, the time and the transaction. Fees are shown only when the
// indexer derived them exactly; otherwise a dash and the reason, never an estimate.
import type { Activity } from "@ballmark/sdk/api-types";
import { useWallet } from "@solana/wallet-adapter-react";
import type { ReactNode } from "react";
import { useNow } from "../hooks/useNow";
import { DASH, fullTime, shortAddress, units, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useActivity } from "../network/queries";
import { External } from "../ui/icons";
import { Price, Num } from "../ui/Num";
import { Empty, Failure, Loading, Stale } from "../ui/states";
import { InfoTip, Term } from "../ui/Tip";
import { ListMore, type PagedQuery } from "./ListMore";
import { RAW_BASIS } from "./rawBasis";
import t from "./table.module.css";
import s from "./ActivityList.module.css";

const activityLabel: Record<Activity["type"], string> = {
  account_created: "Account created",
  faucet: "Test funds",
  deposit: "Deposit",
  withdraw: "Withdrawal",
  order_placed: "Order placed",
  order_cancelled: "Order cancelled",
  trade: "Trade",
  liquidation: "Liquidation",
  adl: "Auto-deleveraging",
  force_close: "Closed by wind-down",
};

export const FEES_UNKNOWN = "This fill paid a spread, so its impact fee cannot be derived exactly from the chain. Ballmark does not estimate it.";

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
      Trade fee <Num>{usdc(BigInt(fees.trade))}</Num> · impact fee <Num>{usdc(BigInt(fees.impact))}</Num>
    </>
  );
}

function details(a: Activity): ReactNode {
  switch (a.type) {
    case "account_created":
      return <>Portfolio {shortAddress(a.portfolio)}</>;
    case "faucet":
      return <>To your wallet{BigInt(a.solLamports) > 0n ? ", with SOL for fees" : ""}</>;
    case "deposit":
      return "Wallet to trading account";
    case "withdraw":
      return "Trading account to wallet";
    case "order_placed":
      return <>{a.side === "bid" ? "Buy" : "Sell"} <Num>{units(BigInt(a.qty), "floor")}</Num> units at <Price value={BigInt(a.price)} /></>;
    case "order_cancelled":
      return a.index === null ? "All orders" : `Order in slot ${a.index + 1} of 8`;
    case "trade":
      return (
        <>
          {a.side === "buy" ? "Bought" : "Sold"} <Num>{units(BigInt(a.qty), "floor")}</Num> units at <Price value={BigInt(a.price)} />
          {a.role === "maker" ? ", your order" : ""}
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
          at mark <Price value={BigInt(a.markPrice)} />
        </>
      );
    case "adl":
      return <>{a.side === "long" ? "Long" : "Short"} reduced from <Num>{units(BigInt(a.qtyBefore), "floor")}</Num> to <Num>{units(BigInt(a.qtyAfter), "floor")}</Num> units</>;
    case "force_close":
      return <><Num>{units(BigInt(a.qty), "floor")}</Num> units at mark <Price value={BigInt(a.markPrice)} /></>;
  }
}

/** Collateral the entry moved, signed, in test USDC; the faucet's grant goes to the wallet. Null when it moved none. */
function amount(a: Activity): { value: string; sub?: string; tone?: "positive" | "negative" } | null {
  switch (a.type) {
    case "faucet":
      return { value: `+${usdc(BigInt(a.usdc))}`, sub: "test USDC to wallet" };
    case "deposit":
      return { value: `+${usdc(BigInt(a.amount))}` };
    case "withdraw":
      return { value: `−${usdc(BigInt(a.amount))}` };
    case "trade":
      return { value: usdc((BigInt(a.qty) * BigInt(a.price)) / 1_000_000n), sub: "value" };
    case "liquidation":
      return { value: `−${usdc(BigInt(a.fee))}`, sub: "fee", tone: "negative" };
    default:
      return null;
  }
}

const dayKey = (sec: number | null) => (sec === null ? "unknown" : new Date(sec * 1000).toDateString());

function dayLabel(sec: number | null, now: number): string {
  if (sec === null) return "Time not known";
  const d = new Date(sec * 1000), today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" }).format(d);
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const NO_ACTIVITY = "Deposits, trades and withdrawals of this wallet appear here, each with its transaction.";

export function ActivityList() {
  const { publicKey } = useWallet();
  const activity = useActivity(publicKey);
  // Without a wallet the list is empty: the account panel and the ticket already ask to connect.
  if (!publicKey) return <Empty title="No activity yet">{NO_ACTIVITY}</Empty>;
  if (!activity.data) return activity.isError ? <Failure title="Activity unavailable" error={activity.error} /> : <Loading />;
  const items = activity.data.pages.flatMap((p) => p.items);
  // With every page loaded and no account creation in it, the indexer did not see the start of this wallet.
  const incomplete = !activity.hasNextPage && !items.some((a) => a.type === "account_created");
  return (
    <>
      <Stale error={activity.isError ? activity.error : null} />
      <ActivityTable rows={items.map((a) => ({ activity: a }))} more={activity} incomplete={incomplete && items.length > 0 ? "Older activity is not available: indexing started later." : null} />
    </>
  );
}

/** One row of the activity table. `market` names the row's market in a list that spans markets. */
export interface ActivityRow { activity: Activity; market?: ReactNode }

/**
 * The activity table, newest first and grouped by day. With `market` on the rows, a Market column follows the time.
 * `incomplete` says which older activity is missing, when the indexed history does not reach back far enough.
 */
export function ActivityTable({ rows, more, incomplete }: { rows: ActivityRow[]; more?: PagedQuery; incomplete: string | null }) {
  const { network, config } = useNetwork();
  const now = useNow(60_000);
  const notes = (
    <p className={t.caption}>
      {incomplete && `${incomplete} `}
      Auto-deleveraging appears only when the operator's keeper caused it; your position on chain is always current.
    </p>
  );
  if (rows.length === 0)
    return (
      <>
        <Empty title="No activity yet">{NO_ACTIVITY}</Empty>
        {notes}
      </>
    );

  const withMarket = rows.some((r) => r.market !== undefined);
  const groups: { key: string; label: string; rows: ActivityRow[] }[] = [];
  for (const r of rows) {
    const key = dayKey(r.activity.blockTime);
    const last = groups.at(-1);
    if (last && last.key === key) last.rows.push(r);
    else groups.push({ key, label: dayLabel(r.activity.blockTime, now), rows: [r] });
  }

  return (
    <>
      <div className={t.scroll}>
        <table className={`${t.table} ${t.stack} ${t.list} ${s.table}`}>
          <thead>
            <tr>
              <th scope="col" className={s.colTime}>Time</th>
              {withMarket && <th scope="col" className={s.colMarket}>Market</th>}
              <th scope="col" className={s.colEvent}>Event</th>
              <th scope="col">Details</th>
              <th scope="col" className={`${t.num} ${s.colAmount}`}>Amount (USDC)</th>
              <th scope="col" className={`${t.num} ${s.colTx}`}>Transaction</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key}>
              <tr className={s.day}>
                <th scope="colgroup" colSpan={withMarket ? 6 : 5}>
                  {g.label}
                </th>
              </tr>
              {g.rows.map(({ activity: a, market }) => {
                const link = a.signature ? explorerUrl("tx", a.signature, network, config.data?.rpcUrl) : null;
                const amt = amount(a);
                return (
                  <tr key={a.id}>
                    <td data-label="Time" data-slot="meta" className={s.time}>
                      {a.blockTime ? <time dateTime={new Date(a.blockTime * 1000).toISOString()} title={fullTime(a.blockTime * 1000)}>{clock.format(a.blockTime * 1000)}</time> : <>Slot <Num>{String(a.slot)}</Num></>}
                    </td>
                    {withMarket && (
                      <td data-label="Market" data-slot="market">
                        {market}
                      </td>
                    )}
                    <td data-label="Event" data-slot="title" className={t.strong}>
                      {activityLabel[a.type]}
                    </td>
                    <td data-label="Details" data-slot="detail" className={t.muted}>
                      {details(a)}
                    </td>
                    <td data-label="Amount (USDC)" data-slot="value" className={t.num}>
                      {amt ? (
                        <>
                          <Num className={amt.tone === "negative" ? t.short : undefined}>{amt.value}</Num>
                          {amt.sub && <span className={t.sub}>{amt.sub}</span>}
                        </>
                      ) : (
                        <span className={t.muted}>{DASH}</span>
                      )}
                    </td>
                    <td data-label="Transaction" data-slot="end" className={t.num}>
                      {a.signature ? (
                        link ? (
                          <a href={link} target="_blank" rel="noopener noreferrer" className={s.tx} aria-label={`Transaction ${a.signature} on Solana Explorer`}>
                            {shortAddress(a.signature)}
                            <External />
                          </a>
                        ) : (
                          shortAddress(a.signature)
                        )
                      ) : (
                        <span className={t.muted}>None of its own</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
      {more && <ListMore query={more} />}
      {notes}
    </>
  );
}
