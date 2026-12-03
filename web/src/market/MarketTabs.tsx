// Under chart and book: the wallet's position and orders, the market's trades, the wallet's activity.
import { useWallet } from "@solana/wallet-adapter-react";
import { describeFailure } from "../lib/failure";
import { price, units, usdc } from "../lib/format";
import { useBook, useTradingAccounts } from "../network/queries";
import { Num } from "../ui/Num";
import { Empty, Failure, Skeleton } from "../ui/states";
import { Tab, TabList, TabPanel, Tabs } from "../ui/Tabs";
import { ActivityList } from "./ActivityList";
import { ConnectFirst } from "./ConnectFirst";
import { TradesTape } from "./TradesTape";
import t from "./table.module.css";

const E6 = 1_000_000n;

export function MarketTabs({ showTrades }: { showTrades: boolean }) {
  const { publicKey } = useWallet();
  const owner = publicKey?.toBase58() ?? null;
  const ownOrders = useBook().data?.orders.filter((o) => o.owner === owner) ?? [];
  return (
    <Tabs defaultValue="positions">
      <TabList aria-label="Positions, orders and history">
        <Tab value="positions">Positions</Tab>
        <Tab value="orders">Orders{ownOrders.length > 0 && <span className={t.count}>{ownOrders.length}</span>}</Tab>
        {showTrades && <Tab value="trades">Trades</Tab>}
        <Tab value="activity">Activity</Tab>
      </TabList>
      <TabPanel value="positions">
        <Positions />
      </TabPanel>
      <TabPanel value="orders">
        <Orders />
      </TabPanel>
      {showTrades && (
        <TabPanel value="trades">
          <TradesTape />
        </TabPanel>
      )}
      <TabPanel value="activity">
        <ActivityList />
      </TabPanel>
    </Tabs>
  );
}

function Positions() {
  const { publicKey } = useWallet();
  const accounts = useTradingAccounts(publicKey);
  if (!publicKey) return <ConnectFirst what="your position" />;
  if (accounts.isPending) return <Skeleton width="100%" height={40} />;
  if (accounts.isError) return <Failure title="Trading account lookup unavailable">{describeFailure(accounts.error)}</Failure>;
  if (!accounts.data.portfolio) return <Empty title="No trading account yet">A trading account holds your collateral and your position. You create it with one transaction.</Empty>;
  return <Empty title="Positions are not read in this build">Reading the position from chain needs the browser SDK, which this build does not include yet.</Empty>;
}

function Orders() {
  const { publicKey } = useWallet();
  const book = useBook();
  if (!publicKey) return <ConnectFirst what="your orders" />;
  if (!book.data) return book.isError ? <Failure title="Order book unavailable">{describeFailure(book.error)}</Failure> : <Skeleton width="100%" height={40} />;
  const owner = publicKey.toBase58();
  const orders = book.data.orders.filter((o) => o.owner === owner).sort((a, b) => a.index - b.index);
  if (orders.length === 0) return <Empty title="No open orders">Limit orders you place rest in your own book, up to 8 at a time.</Empty>;
  return (
    <div className={t.scroll}>
      <table className={t.table}>
        <thead>
          <tr>
            <th scope="col">Side</th>
            <th scope="col" className={t.num}>Price (€m)</th>
            <th scope="col" className={t.num}>Units</th>
            <th scope="col" className={t.num}>Value (USDC)</th>
            <th scope="col" className={t.num}>Slot</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={`${o.book}:${o.index}`}>
              <td className={o.side === "bid" ? t.long : t.short}>{o.side === "bid" ? "Buy" : "Sell"}</td>
              <td className={t.num}>
                <Num>{price(BigInt(o.price))}</Num>
              </td>
              <td className={t.num}>
                <Num>{units(BigInt(o.qty))}</Num>
              </td>
              <td className={t.num}>
                <Num>{usdc((BigInt(o.price) * BigInt(o.qty)) / E6)}</Num>
              </td>
              <td className={t.num}>
                <Num>{String(o.index + 1)}</Num> of 8
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

