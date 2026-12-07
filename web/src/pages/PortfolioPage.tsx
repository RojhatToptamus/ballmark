// The connected wallet across every market (DESIGN.md 10.6). Each market has its own trading account, with its own
// collateral, margin and position; only the wallet is shared. The page shows the wallet and the sum of the accounts'
// equity first, then one row per market where the wallet has a trading account, with that market's deposit and
// withdraw, then the positions, open orders and activity of every market. Every number is read from chain or derived
// from indexed on-chain history.
import type { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { useFundsSlot } from "../lib/fundsSlot";
import { percentBps, sol, usdc } from "../lib/format";
import { netDeposits } from "../lib/pnl";
import { mergeActivity, sumKnown } from "../lib/portfolio";
import { ActivityTable } from "../market/ActivityList";
import { NotDerived, Pnl } from "../market/derived";
import { useFaucet } from "../market/faucet";
import { useFunds } from "../market/Funds";
import { MarketCell, MarketLink, OrderRows, OrdersTable, PositionRow, PositionsTable } from "../market/MarketTabs";
import t from "../market/table.module.css";
import { chainFor, MarketScope, useNetwork } from "../network/NetworkProvider";
import { useUserSnapshot, useWalletHistory } from "../network/queries";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Failure, Loading, Skeleton, Stale } from "../ui/states";
import { Term } from "../ui/Tip";
import { useWalletUi } from "../wallet/walletUi";
import { type MarketAccount, useMarketAccounts } from "./portfolio/useMarketAccounts";
import s from "./PortfolioPage.module.css";

export function PortfolioPage() {
  const { publicKey } = useWallet();
  const { openConnect } = useWalletUi();
  return (
    <div className={s.page}>
      <PageHeader title="Portfolio" meta={publicKey ? "Each market has its own trading account. Collateral in one market does not back a position in another." : undefined} />
      {publicKey ? (
        <Accounts owner={publicKey} />
      ) : (
        <section className={s.panel} aria-label="Account overview">
          <Empty title="You are not signed in" compact action={<Button variant="primary" onClick={openConnect}>Sign in</Button>}>
            Sign in to see your balances, positions and history in every market.
          </Empty>
        </section>
      )}
    </div>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hasData = <T,>(q: { data: T | undefined; isError: boolean }) => q.data !== undefined || q.isError;

function Accounts({ owner }: { owner: PublicKey }) {
  const { markets, rows } = useMarketAccounts(owner);
  // A market is known once its trading accounts are read, or once it is clear that they cannot be.
  const known = markets.data !== undefined && rows.every((r) => r.accounts.data !== undefined || r.accounts.isError || r.config.isError);
  const held = rows.filter((r) => r.accounts.data?.portfolio);
  const unreadable = rows.filter((r) => (r.config.isError && !r.config.data) || (r.accounts.isError && !r.accounts.data) || (r.snapshot.isError && !r.snapshot.data));
  const snapshots = known && held.every((r) => hasData(r.snapshot));
  const none = known && held.length === 0;

  return (
    <>
      <Overview held={held} known={known} unreadable={unreadable.length > 0} />
      <Section id="accounts" title="Trading accounts">
        {markets.isError && !markets.data ? (
          <Failure title="Markets unavailable" error={markets.error} />
        ) : !known ? (
          <AccountsTable>
            <SkeletonRow columns={ACCOUNT_COLUMNS} />
          </AccountsTable>
        ) : (
          <>
            {unreadable.length > 0 && (
              <Failure
                title={`${unreadable.map((r) => r.market.player.name).join(", ")} could not be read`}
                error={unreadable.map((r) => r.config.error ?? r.accounts.error ?? r.snapshot.error).find(Boolean)}
                compact
              />
            )}
            {none ? (
              <Empty title="No trading account yet" action={<Link to="/">Go to markets</Link>}>
                A trading account holds the collateral of one market. Create one on a market's page, then deposit test USDC into it.
              </Empty>
            ) : (
              <AccountsTable>
                {held.map((r) => (
                  <MarketScope key={r.market.slug} market={r.market.slug}>
                    <AccountRow />
                  </MarketScope>
                ))}
              </AccountsTable>
            )}
          </>
        )}
      </Section>
      {!none && (
        <>
          <Section id="positions" title="Positions">
            {snapshots ? (
              <Positions held={held} />
            ) : (
              <PositionsTable showMarket maintenance={null}>
                <SkeletonRows count={held.length} columns={POSITION_COLUMNS} />
              </PositionsTable>
            )}
          </Section>
          <Section id="orders" title="Open orders">
            {snapshots ? (
              <Orders held={held} />
            ) : (
              <OrdersTable showMarket>
                <SkeletonRows count={held.length} columns={ORDER_COLUMNS} />
              </OrdersTable>
            )}
          </Section>
        </>
      )}
      <Section id="activity" title="Activity">
        {/* The list waits for the sections above it, so they do not push it down as they fill. */}
        <Activity rows={rows} ready={known && (none || snapshots)} />
      </Section>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The sum of the accounts' equity, then the shared wallet, with the test faucet. */
function Overview({ held, known, unreadable }: { held: MarketAccount[]; known: boolean; unreadable: boolean }) {
  const { publicKey } = useWallet();
  const { config } = useNetwork();
  // The wallet's test USDC and SOL are the same in every market: read with the selected market's snapshot.
  const wallet = useUserSnapshot(publicKey);
  const faucet = useFaucet(publicKey);
  const total = known ? sumKnown(held.map((r) => r.snapshot.data?.portfolio?.equity)) : null;
  const loading = !known || (total === null && !unreadable);
  const w = wallet.data;

  return (
    <section className={s.panel} aria-label="Account overview">
      {w && <Stale error={wallet.isError ? wallet.error : null} what="Wallet not updated" />}
      <dl className={s.stats}>
        <div className={s.main}>
          <dt>
            <Term definition="The sum of the equity of your trading accounts, each read from chain. Each market keeps its own collateral, so this amount cannot back one position.">Total equity</Term>
          </dt>
          <dd>
            {loading ? (
              <Skeleton width="12ch" />
            ) : held.length === 0 ? (
              <span className={s.muted}>No trading account</span>
            ) : total === null ? (
              <NotDerived reason="Not every market could be read, so the sum is not shown." />
            ) : (
              <>
                <AnimatedNumber text={usdc(total)} value={total} /> <span className={s.unit}>USDC</span>
              </>
            )}
          </dd>
          {/* Without a trading account, the section below says how to create one. */}
          {(loading || held.length > 0) && <dd className={s.sub}>{loading ? <Skeleton width="16ch" /> : `Sum of ${plural(held.length, "trading account", "trading accounts")}`}</dd>}
        </div>
        <div>
          <dt>Wallet</dt>
          <dd>{w ? <><Num>{usdc(w.usdc, "floor")}</Num> <span className={s.unit}>test USDC</span></> : <Skeleton width="10ch" />}</dd>
          <dd className={s.sub}>Not yet in a market</dd>
        </div>
        <div>
          <dt>SOL for fees</dt>
          <dd>{w ? <><Num>{sol(w.lamports)}</Num> <span className={s.unit}>SOL</span></> : <Skeleton width="8ch" />}</dd>
          <dd className={s.sub}>Pays the network fees</dd>
        </div>
      </dl>
      {config.data?.faucet.enabled && (
        <div className={s.actions}>
          <Button onClick={() => faucet.mutate()} loading={faucet.isPending}>
            Get test funds
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * Placeholders in the tables' final shape: the header and rows of the final height, one per trading account while the
 * accounts' snapshots are read (one in all while it is not yet known which markets hold one). A list that turns out
 * empty is replaced by its empty state, which is as high as a header and one row.
 */
interface Column { label: string | null; num?: true }
const ACCOUNT_COLUMNS: Column[] = [{ label: "Market" }, { label: "Equity (USDC)", num: true }, { label: "Withdrawable (USDC)", num: true }, { label: "P&L since deposit (USDC)", num: true }, { label: null }];
const POSITION_COLUMNS: Column[] = [{ label: "Market" }, { label: "Position" }, { label: "Entry ($m)", num: true }, { label: "Value (USDC)", num: true }, { label: "P&L (USDC)", num: true }, { label: "Risk levels" }, { label: null }];
const ORDER_COLUMNS: Column[] = [{ label: "Market" }, { label: "Side" }, { label: "Price ($m)", num: true }, { label: "Size (units)", num: true }, { label: "Value (USDC)", num: true }, { label: "Type" }, { label: null }];

function SkeletonRow({ columns }: { columns: Column[] }) {
  return (
    <tr role="row" aria-busy="true">
      {columns.map((c, i) => (
        <td key={i} role="cell" data-label={c.label ?? undefined} className={c.num ? t.num : undefined}>
          {c.label && <Skeleton width={c.num ? "8ch" : "12ch"} />}
        </td>
      ))}
    </tr>
  );
}

function SkeletonRows({ count, columns }: { count: number; columns: Column[] }) {
  return Array.from({ length: Math.max(count, 1) }, (_, i) => <SkeletonRow key={i} columns={columns} />);
}

/** One row per market where the wallet has a trading account, with that market's deposit and withdraw. */
function AccountsTable({ children }: { children: ReactNode }) {
  return (
    <div className={t.scroll}>
      <table role="table" className={`${t.table} ${t.stack}`}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Market</th>
            <th role="columnheader" scope="col" className={t.num}>Equity (USDC)</th>
            <th role="columnheader" scope="col" className={t.num}>
              <Term definition="Collateral above the initial margin, rounded down, as of the last settlement.">Withdrawable (USDC)</Term>
            </th>
            <th role="columnheader" scope="col" className={t.num}>
              <Term definition="Derived: equity minus deposits plus withdrawals, from this wallet's indexed history in the market. Shown only when that history reaches back to the account creation.">P&L since deposit (USDC)</Term>
            </th>
            <th role="columnheader" scope="col" className={s.fundsCol}>
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    </div>
  );
}

/** The trading account in the market of the surrounding scope. Values wait for its snapshot in their final place. */
function AccountRow() {
  const { publicKey } = useWallet();
  const { chain } = useNetwork();
  const snapshot = useUserSnapshot(publicKey);
  const net = netDeposits(useWalletHistory(publicKey).data, useFundsSlot(publicKey?.toBase58() ?? null, chain?.market.toBase58() ?? null));
  const openFunds = useFunds();
  const pf = snapshot.data?.portfolio ?? null;
  const value = (v: (p: NonNullable<typeof pf>) => ReactNode, width = "10ch") => (pf ? v(pf) : snapshot.isError ? "—" : <Skeleton width={width} />);
  return (
    <tr role="row">
      <td role="cell" data-label="Market">
        <MarketCell />
      </td>
      <td role="cell" data-label="Equity (USDC)" className={t.num}>
        {value((p) => <AnimatedNumber text={usdc(p.equity)} value={p.equity} />)}
      </td>
      <td role="cell" data-label="Withdrawable (USDC)" className={t.num}>
        {value((p) => <AnimatedNumber text={usdc(p.withdrawable, "floor")} value={p.withdrawable} />)}
      </td>
      <td role="cell" data-label="P&L since deposit (USDC)" className={t.num}>
        {value((p) => (net.ok ? <Pnl value={p.equity - net.value} /> : <NotDerived reason={net.reason} />), "6ch")}
      </td>
      <td role="cell" className={t.action}>
        <span className={s.funds}>
          <Button size="sm" onClick={() => openFunds("deposit")} disabled={!pf}>
            Deposit
          </Button>
          <Button size="sm" onClick={() => openFunds("withdraw")} disabled={!pf || pf.withdrawable === 0n}>
            Withdraw
          </Button>
        </span>
      </td>
    </tr>
  );
}

/** The maintenance margin that every one of these markets shares, or null when they differ. */
function sharedMaintenance(rows: MarketAccount[]): string | null {
  const bps = new Set(rows.map((r) => r.snapshot.data!.market.params.mmBps));
  return bps.size === 1 ? percentBps(Number([...bps][0])) : null;
}

function Positions({ held }: { held: MarketAccount[] }) {
  const open = held.filter((r) => r.snapshot.data?.portfolio?.position);
  if (open.length === 0) return <Empty title="No open positions">Your position in a market appears here after your first trade there.</Empty>;
  return (
    <PositionsTable showMarket maintenance={sharedMaintenance(open)}>
      {open.map((r) => (
        <MarketScope key={r.market.slug} market={r.market.slug}>
          <PositionRow showMarket />
        </MarketScope>
      ))}
    </PositionsTable>
  );
}

function Orders({ held }: { held: MarketAccount[] }) {
  const resting = held.filter((r) => {
    const chain = r.config.data ? chainFor(r.config.data) : null;
    return chain !== null && r.snapshot.data?.orders.some((o) => o.marketId === chain.marketId);
  });
  if (resting.length === 0) return <Empty title="No open orders">Limit orders rest in each market's own book, up to 8 at a time, and do not reserve collateral.</Empty>;
  return (
    <OrdersTable showMarket>
      {resting.map((r) => (
        <MarketScope key={r.market.slug} market={r.market.slug}>
          <OrderRows showMarket />
        </MarketScope>
      ))}
    </OrdersTable>
  );
}

const PAGE = 50;

/** The indexed activity of every market in one list, newest first. The faucet's grants go to the wallet. */
function Activity({ rows, ready }: { rows: MarketAccount[]; ready: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const loaded = rows.filter((r) => r.history.data);
  const failed = rows.filter((r) => r.history.isError);
  if (!ready || loaded.length + failed.filter((r) => !r.history.data).length < rows.length) return <Loading />;
  if (loaded.length === 0 && failed.length > 0) return <Failure title="Activity unavailable" error={failed[0].history.error} />;

  const names = new Map(rows.map((r) => [r.market.slug, r.market.player.name]));
  const merged = mergeActivity(loaded.map((r) => ({ market: r.market.slug, items: r.history.data!.items })));
  const incomplete = loaded.filter((r) => !r.history.data!.complete && r.history.data!.items.length > 0).map((r) => r.market.player.name);
  return (
    <>
      <Stale error={failed[0]?.history.error ?? null} />
      <ActivityTable
        rows={merged.slice(0, shown).map(({ market, activity }) => ({
          activity,
          market: activity.type === "faucet" ? <span className={t.muted}>Wallet</span> : <MarketLink slug={market} name={names.get(market) ?? market} />,
        }))}
        more={{ hasNextPage: merged.length > shown, isFetchingNextPage: false, fetchNextPage: () => setShown((n) => n + PAGE) }}
        incomplete={incomplete.length ? `Older activity in ${incomplete.join(", ")} is not available: indexing started later.` : null}
      />
    </>
  );
}
