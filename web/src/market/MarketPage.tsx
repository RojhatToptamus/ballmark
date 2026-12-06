// The market page (DESIGN.md 0.5, 10.5): panels for the header and chart, the order book, the ticket and the account,
// and the trader's positions, orders and history below. Every region reserves its final size. Below 768 px the regions stack: header,
// a Chart | Book | Trades switch, the position summary, the tabs and the account; the ticket opens as a bottom sheet
// from a sticky trade bar.
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { describeFailure } from "../lib/failure";
import { units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { entryPrice, positionPnl } from "../lib/pnl";
import { useNetwork } from "../network/NetworkProvider";
import { useExplained } from "../network/outage";
import { useAuction, useBook, useFixing, useLiveMarketState, useUserSnapshot, useWalletHistory } from "../network/queries";
import { useMarkets } from "../markets/useMarkets";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { PageMessage } from "../ui/PageMessage";
import { RegionBoundary } from "../ui/RegionBoundary";
import { Segmented } from "../ui/Segmented";
import { Skeleton } from "../ui/states";
import { useWalletUi } from "../wallet/walletUi";
import { AccountPanel } from "./AccountPanel";
import { ChartPanel } from "./ChartPanel";
import { ClosePositionDialog } from "./ClosePosition";
import { useFaucet } from "./faucet";
import { useFunds } from "./Funds";
import { useSetup } from "./setup";
import { NotDerived, Pnl } from "./derived";
import { MarketHeader } from "./MarketHeader";
import { MarketTabs } from "./MarketTabs";
import { OrderBook } from "./OrderBook";
import { PrecisionProvider } from "./precision";
import { Ticket, type TicketSide } from "./Ticket";
import { TradesTape } from "./TradesTape";
import s from "./MarketPage.module.css";

type Panel = "chart" | "book" | "trades";

export function MarketPage() {
  const { config, market, selectMarket } = useNetwork();
  const { slug = null } = useParams();
  const mobile = useMediaQuery("(width < 48rem)");
  const [panel, setPanel] = useState<Panel>("chart");
  const [side, setSide] = useState<TicketSide>("long");
  const [sheet, setSheet] = useState(false);
  const marketState = useLiveMarketState();
  const explained = useExplained(config.error);
  // The header's own data: the opening note needs the auction and the book, the transfer banner the claim. Their
  // first answers are part of the page's first render, so a note never pushes the chart down when it arrives.
  const auction = useAuction();
  const book = useBook();
  const claimId = marketState.data?.activeClaimId ?? null;
  const claim = useFixing(claimId ?? "", claimId !== null);
  const markets = useMarkets();
  const known = markets.data?.some((m) => m.slug === slug) ?? false;
  // The page selects its market for the whole app: reads, transactions and the signing prompt use it.
  useEffect(() => { if (known) selectMarket(slug); }, [known, slug, selectMarket]);

  if (markets.data && !known)
    return (
      <PageMessage title="Market not found" action={<Link to="/">Go to markets</Link>}>
        There is no market {slug}.
      </PageMessage>
    );
  const failure = markets.isError && !markets.data ? markets.error : config.isError && !config.data && market === slug ? config.error : null;
  if (failure) return <PageMessage title="Market unavailable">The market's configuration could not be read.{explained ? "" : ` ${describeFailure(failure)}`}</PageMessage>;
  // the selected market's configuration first: the page's notes and controls depend on it
  if (market !== slug || !config.data) return <MarketPageSkeleton />;

  // The page's layout depends on the market phase (pre-opening has a limit-only ticket, the auction view and fewer
  // stats). It renders once the phase and the header's data are known, all at once, so nothing moves when they arrive.
  // isFetched, not isError: a failed query that retries when the page mounts is pending again, and the page must not
  // fall back to the skeleton (and unmount itself) on every retry.
  if (!marketState.data && !marketState.query.isFetched) return <MarketPageSkeleton />;
  if (!auction.isFetched || !book.isFetched || (claimId !== null && !claim.isFetched)) return <MarketPageSkeleton />;

  const openSheet = (next: TicketSide) => {
    setSide(next);
    setSheet(true);
  };

  return (
    <PrecisionProvider>
      <div className={s.page}>
        <div className={s.head}>
          <RegionBoundary name="The market header">
            <MarketHeader />
          </RegionBoundary>
        </div>
        {mobile && (
          <div className={s.switch}>
            <Segmented<Panel>
              label="Market view"
              value={panel}
              onChange={setPanel}
              block
              options={[
                { value: "chart", label: marketState.data?.phase === "PRE_OPENING" ? "Auction" : "Chart" },
                { value: "book", label: "Book" },
                { value: "trades", label: "Trades" },
              ]}
            />
          </div>
        )}
        <section className={s.chart} data-active={!mobile || panel === "chart"} aria-label="Price chart">
          <RegionBoundary name="The price chart">
            <ChartPanel />
          </RegionBoundary>
        </section>
        <section className={s.book} data-active={!mobile || panel === "book"} aria-label="Order book">
          <RegionBoundary name="The order book">
            <OrderBook />
          </RegionBoundary>
        </section>
        {mobile && (
          <section className={s.tape} data-active={panel === "trades"} aria-label="Trades">
            <RegionBoundary name="The trades">
              <TradesTape />
            </RegionBoundary>
          </section>
        )}
        {mobile && <PositionSummary />}
        <aside className={s.side} aria-label="Trade">
          {!mobile && (
            <RegionBoundary name="The ticket">
              <Ticket side={side} onSideChange={setSide} />
            </RegionBoundary>
          )}
          <RegionBoundary name="The account">
            <AccountPanel />
          </RegionBoundary>
        </aside>
        <section className={s.tabs} aria-label="Your positions, orders and history">
          <RegionBoundary name="Positions, orders and history">
            <MarketTabs showTrades={!mobile} />
          </RegionBoundary>
        </section>
        {mobile && (
          <>
            <TradeBar onOpen={openSheet} />
            <Dialog open={sheet} onOpenChange={setSheet} title="Trade">
              <Ticket side={side} onSideChange={setSide} bare onSubmit={() => setSheet(false)} />
            </Dialog>
          </>
        )}
      </div>
    </PrecisionProvider>
  );
}

/** The page's frame while the market state loads: header, chart and side column as blocks of their final size. */
function MarketPageSkeleton() {
  return (
    <div className={s.page} aria-busy="true">
      <div className={s.head}>
        <div className={s.skeletonHead}>
          <Skeleton width="min(28ch, 60%)" lines={2} />
          <Skeleton width="min(48ch, 100%)" lines={2} />
        </div>
      </div>
      <section className={s.chart}>
        <div className={s.skeletonBlock} />
      </section>
      <section className={s.book}>
        <div className={s.skeletonBlock} />
      </section>
      <aside className={s.side}>
        <div className={s.skeletonTicket} />
      </aside>
    </div>
  );
}

/** Phone layout: the position at a glance between the market panel and the tabs. */
function PositionSummary() {
  const { publicKey } = useWallet();
  const snap = useUserSnapshot(publicKey).data;
  const history = useWalletHistory(publicKey).data;
  const [closing, setClosing] = useState(false);
  if (!publicKey) return null;
  // While the snapshot loads, a placeholder of the summary's height holds its place.
  // Only an open position has a summary. Nothing is reserved while the snapshot loads: most wallets have none.
  if (!snap?.portfolio) return null;
  const pos = snap.portfolio.position;
  // Without a position the tabs below say so; the summary shows only an open position.
  if (!pos) return null;
  const entry = entryPrice(history, pos);
  return (
    <section className={s.summary} aria-label="Your position">
    <div className={s.summaryRow}>
      <dl className={s.summaryFacts}>
        <div>
          <dt>Position</dt>
          <dd className={pos.side === "long" ? s.long : s.short}>
            {pos.side === "long" ? "Long" : "Short"} <Num>{units(pos.qty, "floor")}</Num>
          </dd>
        </div>
        <div>
          <dt>Value</dt>
          <dd>
            <Num>{usdc((pos.qty * snap.market.markPrice) / 1_000_000n)}</Num>
          </dd>
        </div>
        <div>
          <dt>P&L</dt>
          <dd>{entry.ok ? <Pnl value={positionPnl(pos.side, pos.qty, entry.value, snap.market.markPrice)} /> : <NotDerived reason={entry.reason} />}</dd>
        </div>
      </dl>
      <Button size="sm" onClick={() => setClosing(true)}>
        Close
      </Button>
      <ClosePositionDialog open={closing} onOpenChange={setClosing} />
    </div>
    </section>
  );
}

/**
 * The phone's trade bar. Before the opening it says that only limit orders rest; while new positions are paused it
 * offers to close an open position, or shows the buttons disabled under the reason.
 */
function TradeBar({ onOpen }: { onOpen: (side: TicketSide) => void }) {
  const { config } = useNetwork();
  const { data: st } = useLiveMarketState();
  const { publicKey } = useWallet();
  const position = useUserSnapshot(publicKey).data?.portfolio?.position ?? null;
  const [closing, setClosing] = useState(false);
  const status = st && config.data ? marketStatus(st, config.data.market.params) : null;
  const pre = status?.phase === "PRE_OPENING";
  const paused = !pre && status?.openBlocked ? status.openBlocked : null;
  const setup = useSetup();
  const faucet = useFaucet(publicKey);
  const openFunds = useFunds();
  const { openConnect } = useWalletUi();

  // Until the account holds collateral, the bar is the next setup step (setup.ts). Creating the account opens the
  // ticket, whose main button sends the transaction and shows its cost.
  if (setup.next !== "ready" && setup.next !== null) {
    const step =
      setup.next === "connect" ? { label: "Connect wallet", run: openConnect }
      : setup.next === "funds" ? { label: "Get test funds", run: () => faucet.mutate() }
      : setup.next === "account" ? { label: "Create trading account", run: () => onOpen("long") }
      : { label: "Deposit test USDC", run: () => openFunds("deposit") };
    return (
      <div className={s.tradeBar}>
        <Button variant="primary" size="lg" block className={s.barWide} loading={faucet.isPending} disabled={faucet.isPending || (setup.next === "funds" && !config.data?.faucet.enabled)} onClick={step.run}>
          {step.label}
        </Button>
      </div>
    );
  }

  if (paused && position)
    return (
      <div className={s.tradeBar}>
        <p className={s.barNote}>{paused}</p>
        <Button variant="secondary" size="lg" block className={s.barWide} onClick={() => setClosing(true)}>
          Close position
        </Button>
        <ClosePositionDialog open={closing} onOpenChange={setClosing} />
      </div>
    );
  return (
    <div className={s.tradeBar}>
      {(pre || paused) && <p className={s.barNote}>{pre ? "Opening auction: limit orders only" : paused}</p>}
      <Button variant="longTint" size="lg" block disabled={!!paused} onClick={() => onOpen("long")}>
        Long
      </Button>
      <Button variant="shortTint" size="lg" block disabled={!!paused} onClick={() => onOpen("short")}>
        Short
      </Button>
    </div>
  );
}
