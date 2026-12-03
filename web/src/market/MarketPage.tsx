// The market page: price and state at the top left, a dominant chart, a narrow order book, the ticket on the
// right, and the user's positions, orders and history below. Below 768 px the regions stack in this order: header,
// the chart, book and trades switch, a position summary, the tabs, the account and faucet. The ticket opens as a
// bottom sheet from a sticky trade bar.
import { useWallet } from "@solana/wallet-adapter-react";
import { useState } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { describeFailure } from "../lib/failure";
import { units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { entryPrice, positionPnl } from "../lib/pnl";
import { useNetwork } from "../network/NetworkProvider";
import { useLiveMarketState, useUserSnapshot, useWalletHistory } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { Segmented } from "../ui/Segmented";
import { RegionBoundary } from "../ui/RegionBoundary";
import { Failure } from "../ui/states";
import { AccountPanel } from "./AccountPanel";
import { ChartPanel } from "./ChartPanel";
import { ClosePositionDialog } from "./ClosePosition";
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
  const { config } = useNetwork();
  const mobile = useMediaQuery("(max-width: 767px)");
  const [panel, setPanel] = useState<Panel>("chart");
  const [side, setSide] = useState<TicketSide>("long");
  const [sheet, setSheet] = useState(false);

  if (config.isError && !config.data) {
    return (
      <div className={s.unavailable}>
        <h1>Market unavailable</h1>
        <Failure title="The market's configuration could not be read.">{describeFailure(config.error)}</Failure>
      </div>
    );
  }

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
        <div className={s.switch}>
          <Segmented<Panel>
            label="Market view"
            value={panel}
            onChange={setPanel}
            block
            options={[
              { value: "chart", label: "Chart" },
              { value: "book", label: "Book" },
              { value: "trades", label: "Trades" },
            ]}
          />
        </div>
        <section className={s.chart} data-active={panel === "chart"} aria-label="Price chart">
          <RegionBoundary name="The price chart">
            <ChartPanel />
          </RegionBoundary>
        </section>
        <section className={s.book} data-active={panel === "book"} aria-label="Order book">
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
          <section className={s.summary} aria-label="Your position">
            <PositionSummary />
          </section>
        )}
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

/** Phone layout: the position at a glance between the market panel and the tabs. */
function PositionSummary() {
  const { publicKey } = useWallet();
  const snap = useUserSnapshot(publicKey).data;
  const history = useWalletHistory(publicKey).data;
  const [closing, setClosing] = useState(false);
  if (!publicKey || !snap?.portfolio) return null;
  const pos = snap.portfolio.position;
  if (!pos) return <p className={s.summaryEmpty}>No open position</p>;
  const entry = entryPrice(history, pos);
  return (
    <div className={s.summaryRow}>
      <dl className={s.summaryFacts}>
        <div>
          <dt>Position</dt>
          <dd className={pos.side === "long" ? s.long : s.short}>
            {pos.side === "long" ? "Long" : "Short"} <Num>{units(pos.qty, "floor")}</Num>
          </dd>
        </div>
        <div>
          <dt>Value (USDC)</dt>
          <dd>
            <Num>{usdc((pos.qty * snap.market.markPrice) / 1_000_000n)}</Num>
          </dd>
        </div>
        <div>
          <dt>P&L (derived)</dt>
          <dd>{entry.ok ? <Pnl value={positionPnl(pos.side, pos.qty, entry.value, snap.market.markPrice)} /> : <NotDerived reason={entry.reason} />}</dd>
        </div>
      </dl>
      <Button size="sm" onClick={() => setClosing(true)}>
        Close
      </Button>
      <ClosePositionDialog open={closing} onOpenChange={setClosing} />
    </div>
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
  const paused = !pre && status?.openBlocked ? (status.phase === "FIXING_UNDER_REVIEW" ? "New positions are paused during the transfer review" : status.openBlocked) : null;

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
      {(pre || paused) && <p className={s.barNote}>{pre ? "Opening auction · limit orders only" : paused}</p>}
      <Button variant="long" size="lg" block disabled={!!paused} onClick={() => onOpen("long")}>
        Long
      </Button>
      <Button variant="short" size="lg" block disabled={!!paused} onClick={() => onOpen("short")}>
        Short
      </Button>
    </div>
  );
}
