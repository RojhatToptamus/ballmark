// Under chart and book: the wallet's position and orders (read from chain), the market's trades and the wallet's
// activity (indexed).
import { cancelOrderIxs, liquidationMarks, ORDER_FLAG, type OwnOrder, readUserSnapshot, type UserSnapshot } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { type ReactNode, useState } from "react";
import { useNewKeys } from "../hooks/useNewKeys";
import { Link } from "react-router";
import { Avatar } from "../identity/Avatar";
import { usdMillions, percentBps, price, units, usdc, withSign } from "../lib/format";
import { entryPrice, positionPnl } from "../lib/pnl";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot, useWalletHistory } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { Button } from "../ui/Button";
import { Price, Num } from "../ui/Num";
import { Empty, Failure, Loading, Stale } from "../ui/states";
import { Tab, TabList, TabPanel, Tabs } from "../ui/Tabs";
import { Term } from "../ui/Tip";
import { ActivityList } from "./ActivityList";
import { NotDerived, Pnl } from "./derived";
import { EventsList } from "./EventsList";
import { ClosePositionDialog } from "./ClosePosition";
import { sameOrder } from "./orderSlots";
import { TradesTape } from "./TradesTape";
import t from "./table.module.css";

const E6 = 1_000_000n;

export function MarketTabs({ showTrades }: { showTrades: boolean }) {
  const { publicKey } = useWallet();
  const { chain } = useNetwork();
  const snap = useUserSnapshot(publicKey).data;
  const ownOrders = snap && chain ? snap.orders.filter((o) => o.marketId === chain.marketId) : [];
  return (
    <Tabs defaultValue="positions">
      <TabList aria-label="Positions, orders and history">
        {/* With a wallet the counts are shown (also 0); while its snapshot loads their place is held. */}
        <Tab value="positions" count={publicKey ? (snap ? (snap.portfolio?.position ? 1 : 0) : "pending") : undefined}>
          Positions
        </Tab>
        <Tab value="orders" count={publicKey ? (snap ? ownOrders.length : "pending") : undefined}>
          Orders
        </Tab>
        {showTrades && <Tab value="trades">Trades</Tab>}
        <Tab value="activity">Activity</Tab>
        <Tab value="events">Market events</Tab>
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
      <TabPanel value="events">
        <EventsList />
      </TabPanel>
    </Tabs>
  );
}

const NO_POSITION = <Empty title="No open position">Your position appears here after your first trade.</Empty>;
const NO_ORDERS = <Empty title="No open orders">Limit orders rest in your own book, up to 8 at a time, and do not reserve collateral.</Empty>;

/** Shared states of the wallet's own data: no wallet, loading, failure, no trading account. */
function useOwnData(empty: ReactNode): { snap: UserSnapshot; delayed: ReactNode } | { view: ReactNode } {
  const { publicKey } = useWallet();
  const accounts = useTradingAccounts(publicKey);
  const snapshot = useUserSnapshot(publicKey);
  // Without a wallet the lists are simply empty: the account panel and the ticket already ask to connect.
  if (!publicKey) return { view: empty };
  const failure = accounts.error ?? snapshot.error;
  if (failure && !snapshot.data) return { view: <Failure title="Account unavailable" error={failure} /> };
  if (!snapshot.data) return { view: <Loading /> };
  // Without a trading account the list is simply empty: the account panel shows the setup steps once.
  if (!snapshot.data.portfolio) return { view: empty };
  return { snap: snapshot.data, delayed: <Stale error={snapshot.isError ? snapshot.error : null} /> };
}

export function Positions() {
  const own = useOwnData(NO_POSITION);
  if ("view" in own) return own.view;
  const { market, portfolio } = own.snap;
  if (!portfolio!.position)
    return (
      <>
        {own.delayed}
        {NO_POSITION}
      </>
    );
  return (
    <PositionsTable maintenance={percentBps(Number(market.params.mmBps))} delayed={own.delayed}>
      <PositionRow />
    </PositionsTable>
  );
}

/**
 * The positions table. `maintenance` is the maintenance margin of every row's market, when the rows share one; the
 * risk levels' definition names it.
 */
export function PositionsTable({ showMarket = false, maintenance, delayed, children }: { showMarket?: boolean; maintenance: string | null; delayed?: ReactNode; children: ReactNode }) {
  const margin = maintenance ? `the maintenance margin is ${maintenance} of the position's value` : "each market's maintenance margin is a share of the position's value";
  return (
    <div className={t.scroll}>
      {delayed}
      <table role="table" className={`${t.table} ${t.stack}`}>
        <thead role="rowgroup">
          <tr role="row">
            {showMarket && <th role="columnheader" scope="col">Market</th>}
            <th role="columnheader" scope="col">Position</th>
            <th role="columnheader" scope="col" className={t.num}>
              <Term definition="Derived: the size-weighted average price of this wallet's indexed fills since the position opened. Shown only when the indexed history reaches back to the account creation and adds up to the position on chain.">
                Entry ($m)
              </Term>
            </th>
            <th role="columnheader" scope="col" className={t.num}>Value (USDC)</th>
            <th role="columnheader" scope="col" className={t.num}>
              <Term definition="Derived: (mark − entry) × size, the other way round for a short. Fees and the spread are not included. Pending profit is shown under it when there is any.">P&L (USDC)</Term>
            </th>
            <th role="columnheader" scope="col">
              <Term definition={`Derived from the on-chain margin rule: ${margin}. Past the first level another trader can take the position over; past the second, the keeper liquidates it. Rounding, the minimum margin and later fees are ignored.`}>
                Risk levels
              </Term>
            </th>
            <th role="columnheader" scope="col" className={t.actionCol}>
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    </div>
  );
}

/** The position of the wallet in the market of the surrounding scope, as one table row; nothing without one. */
export function PositionRow({ showMarket = false }: { showMarket?: boolean }) {
  const { publicKey } = useWallet();
  const snap = useUserSnapshot(publicKey).data;
  const history = useWalletHistory(publicKey).data;
  const [closing, setClosing] = useState(false);
  const portfolio = snap?.portfolio ?? null;
  const pos = portfolio?.position ?? null;
  if (!snap || !portfolio || !pos) return null;
  const { market } = snap;
  const value = (pos.qty * market.markPrice) / E6;
  const entry = entryPrice(history, pos);
  // The levels follow from the position as last settled; after a newer oracle update they would be out of date.
  const current = pos.lastRefreshSlot >= market.lastOracleSlot;
  const marks = liquidationMarks(pos.side, pos.qty, portfolio.equity + pos.pendingProfit, market.markPrice, market.params.mmBps);
  const beyond = pos.side === "long" ? "below" : "above";
  return (
    <tr role="row">
      {showMarket && (
        <td role="cell" data-label="Market">
          <MarketCell />
        </td>
      )}
      <td role="cell" data-label="Position">
        <span className={`${t.strong} ${pos.side === "long" ? t.long : t.short}`}>{pos.side === "long" ? "Long" : "Short"}</span>{" "}
        <Num>{units(pos.qty, "floor")}</Num> units
      </td>
      <td role="cell" data-label="Entry ($m)" className={t.num}>
        {entry.ok ? <Num>{price(entry.value, 4)}</Num> : <NotDerived reason={entry.reason} />}
      </td>
      <td role="cell" data-label="Value (USDC)" className={t.num}>
        <Num>{usdc(value)}</Num>
      </td>
      <td role="cell" data-label="P&L (USDC)" className={t.num}>
        {entry.ok ? <Pnl value={positionPnl(pos.side, pos.qty, entry.value, market.markPrice)} /> : <NotDerived reason={entry.reason} />}
        {pos.pendingProfit !== 0n && (
          <span className={t.sub}>
            <Term definition="Profit credited to the position. It moves into your equity once the losing side has settled.">Pending</Term> <Num>{withSign(pos.pendingProfit, usdc(pos.pendingProfit))}</Num>
          </span>
        )}
      </td>
      <td role="cell" data-label="Risk levels">
        {!current ? (
          <NotDerived reason="The position was last settled before the latest oracle update, so the levels would be out of date. They return after the next refresh." />
        ) : marks.liquidation === null ? (
          <Term definition="At 1x a long's equity always equals the value of the position, so it never falls below the maintenance margin.">None at 1x</Term>
        ) : (
          <>
            Liquidation {beyond} <Price value={marks.liquidation} />
            <span className={t.sub}>
              Collateral used up {beyond} <Price value={marks.bankrupt!} />
            </span>
          </>
        )}
      </td>
      <td role="cell" className={t.action}>
        <Button size="sm" onClick={() => setClosing(true)}>
          Close
        </Button>
        <ClosePositionDialog open={closing} onOpenChange={setClosing} />
      </td>
    </tr>
  );
}

const flagNames = (flags: number) =>
  [flags & ORDER_FLAG.PRICE_IMPROVE && "Price improve", flags & ORDER_FLAG.REDUCE_ONLY && "Reduce only", flags & ORDER_FLAG.POST_ONLY && "Post only"].filter(Boolean).join(", ");

/** The wallet's open orders in the market of the surrounding scope, by slot. */
function useOwnOrders(snap: UserSnapshot | undefined): OwnOrder[] {
  const { chain } = useNetwork();
  return snap && chain ? snap.orders.filter((o) => o.marketId === chain.marketId).sort((a, b) => a.index - b.index) : [];
}

/** Cancels one order, or all orders, in the market of the surrounding scope. */
function useCancel(): (target: OwnOrder | "all") => void {
  const { connection, chain } = useNetwork();
  const { publicKey } = useWallet();
  const keys = useTradingAccounts(publicKey).data;
  const run = useTx();
  return (target) => {
    if (!connection || !chain || !publicKey || !keys?.book) return;
    const accounts = keys, book = keys.book;
    void run({
      title: target === "all" ? "Cancel all orders" : `Cancel ${target.side === "bid" ? "buy" : "sell"} order at ${usdMillions(target.price)}`,
      build: async () => {
        if (target === "all") return cancelOrderIxs(chain, publicKey, { book }, "all");
        // The slot may hold a different order by now (filled, cancelled, or replaced from another tab).
        const fresh = await readUserSnapshot(connection, chain, publicKey, accounts);
        const now = fresh.orders.find((o) => o.index === target.index);
        if (!now || !sameOrder(now, target)) throw new Error("This order was filled, cancelled or replaced since you chose to cancel it.");
        return cancelOrderIxs(chain, publicKey, { book }, target.index);
      },
    });
  };
}

/** The wallet's open orders. With a `title`, the heading row carries "Cancel all"; without, a toolbar above. */
export function Orders({ title }: { title?: ReactNode } = {}) {
  const own = useOwnData(NO_ORDERS);
  const orders = useOwnOrders("view" in own ? undefined : own.snap);
  const cancel = useCancel();
  if ("view" in own)
    return (
      <>
        {title}
        {own.view}
      </>
    );
  if (orders.length === 0)
    return (
      <>
        {title}
        {own.delayed}
        {NO_ORDERS}
      </>
    );
  const cancelAll = (
    <Button size="sm" variant="ghost" onClick={() => cancel("all")}>
      Cancel all
    </Button>
  );
  return (
    <>
      {title ? (
        <div className={t.headRow}>
          {title}
          {orders.length > 1 && cancelAll}
        </div>
      ) : (
        orders.length > 1 && <div className={t.toolbar}>{cancelAll}</div>
      )}
      <OrdersTable delayed={own.delayed}>
        <OrderRows />
      </OrdersTable>
    </>
  );
}

export function OrdersTable({ showMarket = false, delayed, children }: { showMarket?: boolean; delayed?: ReactNode; children: ReactNode }) {
  return (
    <div className={t.scroll}>
      {delayed}
      <table role="table" className={`${t.table} ${t.stack}`}>
        <thead role="rowgroup">
          <tr role="row">
            {showMarket && <th role="columnheader" scope="col">Market</th>}
            <th role="columnheader" scope="col" className={t.side}>Side</th>
            <th role="columnheader" scope="col" className={t.num}>Price ($m)</th>
            <th role="columnheader" scope="col" className={t.num}>Size (units)</th>
            <th role="columnheader" scope="col" className={t.num}>Value (USDC)</th>
            <th role="columnheader" scope="col">Type</th>
            <th role="columnheader" scope="col" className={t.actionCol}>
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    </div>
  );
}

/** The wallet's open orders in the market of the surrounding scope, as table rows. */
export function OrderRows({ showMarket = false }: { showMarket?: boolean }) {
  const { publicKey } = useWallet();
  const snap = useUserSnapshot(publicKey).data;
  const orders = useOwnOrders(snap);
  const cancel = useCancel();
  const orderKey = (o: OwnOrder) => `${o.index}:${o.side}:${o.price}:${o.qty}`;
  // Until the snapshot is read there is no list yet, so the first orders read are not new.
  const fresh = useNewKeys(snap ? orders.map(orderKey) : null);
  return orders.map((o) => (
    <tr role="row" key={o.index} className={fresh.has(orderKey(o)) ? t.fresh : undefined}>
      {showMarket && (
        <td role="cell" data-label="Market">
          <MarketCell />
        </td>
      )}
      <td role="cell" data-label="Side" className={o.side === "bid" ? t.long : t.short}>{o.side === "bid" ? "Buy" : "Sell"}</td>
      <td role="cell" data-label="Price ($m)" className={t.num}>
        <Num>{price(o.price, 4)}</Num>
      </td>
      <td role="cell" data-label="Size (units)" className={t.num}>
        <Num>{units(o.qty, "floor")}</Num>
      </td>
      <td role="cell" data-label="Value (USDC)" className={t.num}>
        <Num>{usdc((o.price * o.qty) / E6)}</Num>
      </td>
      <td role="cell" data-label="Type">{flagNames(o.flags) || "Limit"}</td>
      <td role="cell" className={t.action}>
        <Button size="sm" onClick={() => cancel(o)}>
          Cancel
        </Button>
      </td>
    </tr>
  ));
}

/** A market, named by its player, with a link to its page. */
export function MarketLink({ slug, name }: { slug: string; name: string }) {
  return (
    <Link to={`/markets/${slug}`} className={t.market}>
      <Avatar marketId={slug} size="xs" />
      <span>{name}</span>
    </Link>
  );
}

/** The market of a row, for lists that span markets (the portfolio): the market of the surrounding scope. */
export function MarketCell() {
  const c = useNetwork().config.data;
  return c ? <MarketLink slug={c.market.slug} name={c.market.player.name} /> : null;
}
