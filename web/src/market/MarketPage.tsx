// The market page: price and state at the top left, a dominant chart, a narrow order book, the ticket on the
// right, and the user's positions, orders and history below. Below 768 px the regions stack and the ticket
// opens as a bottom sheet from a sticky Long / Short bar.
import { useState } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { describeFailure } from "../lib/failure";
import { useNetwork } from "../network/NetworkProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Segmented } from "../ui/Segmented";
import { Failure } from "../ui/states";
import { AccountPanel } from "./AccountPanel";
import { ChartPanel } from "./ChartPanel";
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
          <MarketHeader />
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
          <ChartPanel />
        </section>
        <section className={s.book} data-active={panel === "book"} aria-label="Order book">
          <OrderBook />
        </section>
        {mobile && (
          <section className={s.tape} data-active={panel === "trades"} aria-label="Trades">
            <TradesTape />
          </section>
        )}
        <aside className={s.side} aria-label="Trade">
          {!mobile && <Ticket side={side} onSideChange={setSide} />}
          <AccountPanel />
        </aside>
        <section className={s.tabs} aria-label="Your positions, orders and history">
          <MarketTabs showTrades={!mobile} />
        </section>
        {mobile && (
          <>
            <div className={s.tradeBar}>
              <Button variant="long" size="lg" block onClick={() => openSheet("long")}>
                Long
              </Button>
              <Button variant="short" size="lg" block onClick={() => openSheet("short")}>
                Short
              </Button>
            </div>
            <Dialog open={sheet} onOpenChange={setSheet} title="Trade">
              <Ticket side={side} onSideChange={setSide} bare onSubmit={() => setSheet(false)} />
            </Dialog>
          </>
        )}
      </div>
    </PrecisionProvider>
  );
}
