// Order book from GET /book: asks above, bids below, depth bars from the right, the mark and spread between.
// Levels outside the trade band are dimmed behind a labelled boundary. Levels with the wallet's own orders carry a
// marker bar and say so to screen readers. The book is as tall as the chart in every state.
import { useWallet } from "@solana/wallet-adapter-react";
import { useMemo } from "react";
import { aggregate, type Level } from "../lib/book";
import { describeFailure } from "../lib/failure";
import { fixed, percentE6, price, units, usdc } from "../lib/format";
import { useMarketState, useBook } from "../network/queries";
import { Num } from "../ui/Num";
import { Delayed, Empty, Failure } from "../ui/states";
import { type Precision, usePrecision } from "./precision";
import { Dropdown } from "../ui/Dropdown";
import { InfoTip } from "../ui/Tip";
import s from "./OrderBook.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

const STEP: Record<Precision, bigint> = { 2: 10_000n, 3: 1_000n, 4: 100n };
const E6 = 1_000_000n;

export function OrderBook() {
  const book = useBook();
  const phase = useMarketState().data?.phase;
  const owner = useWallet().publicKey?.toBase58() ?? null;
  const [precision, setPrecision] = usePrecision();
  const decimals = precision;
  const data = book.data;
  const open = phase !== undefined && phase !== "PRE_OPENING";
  const levels = useMemo(
    () => (data ? aggregate(data.orders, STEP[precision], data.band, owner, open ? BigInt(data.markPrice) : null) : null),
    [data, precision, owner, open],
  );

  return (
    <div className={s.root}>
      <div className={s.top}>
        <h2 className={s.title}>Order book</h2>
        <InfoTip label="About the order book">
          Each trader keeps up to 8 orders in their own book, and a taker fills one book at a time. An order does not
          reserve collateral, so a fill fails when the maker no longer has the margin. Orders that fill at the mark
          show the price they fill at now.
        </InfoTip>
        <span className={s.precision}>
          <Dropdown<string>
            label="Price precision"
            value={String(precision)}
            onChange={(v) => setPrecision(Number(v) as Precision)}
            options={[
              { value: "2", label: "0.01" },
              { value: "3", label: "0.001" },
              { value: "4", label: "0.0001" },
            ]}
          />
        </span>
      </div>

      {data && book.isError && <Delayed>Not updated: {describeFailure(book.error)}</Delayed>}
      {data && levels ? (
        data.orders.length === 0 ? (
          <div className={s.area}>
            <Empty title="No resting orders" fill>
              {phase === "PRE_OPENING"
                ? "Auction orders appear here. The market opens at the price that matches the most quantity."
                : "Orders that traders rest in their books appear here."}
            </Empty>
          </div>
        ) : (
          <div className={s.table} role="table" aria-label="Order book" aria-describedby="book-mid">
            <div className={s.head} role="row">
              <span role="columnheader">Price (€m)</span>
              <span role="columnheader">Size</span>
              <span role="columnheader">Total (USDC)</span>
            </div>
            {/* Before the opening the mark is a placeholder nobody traded: no mark row and no band boundary. */}
            <Side levels={levels.asks} side="ask" decimals={decimals} band={open ? data.band.high : null} max={maxCumulative(levels.asks, levels.bids)} />
            <Mid id="book-mid" mark={open ? BigInt(data.markPrice) : null} bestAsk={levels.bestAsk} bestBid={levels.bestBid} decimals={decimals} />
            <Side levels={levels.bids} side="bid" decimals={decimals} band={open ? data.band.low : null} max={maxCumulative(levels.asks, levels.bids)} />
          </div>
        )
      ) : book.isError ? (
        <div className={s.area}>
          <Failure title="Order book unavailable" fill>
            {describeFailure(book.error)}
          </Failure>
        </div>
      ) : (
        <div className={`${s.area} ${s.loading}`} aria-busy="true">
          {Array.from({ length: 13 }, (_, i) => (
            <span key={i} className={s.skeletonRow} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Levels shown per side, nearest the mark first. The side's height is reserved for these, the band-limit row and
 *  the "more levels" row (--book-rows in tokens.css), so the book shows whole rows and never changes height. */
const BOOK_LEVELS = 8;

const maxCumulative = (a: Level[], b: Level[]) => [...a, ...b].reduce((m, l) => (l.cumulative > m ? l.cumulative : m), 0n);

function Side({ levels, side, decimals, band, max }: { levels: Level[]; side: "ask" | "bid"; decimals: number; band: string | null; max: bigint }) {
  let total = 0n;
  const all = levels.map((l) => ({ level: l, total: (total += l.notional) }));
  const rows = all.slice(0, BOOK_LEVELS);
  const hidden = all.length - rows.length;
  const boundary = band === null ? -1 : levels.findIndex((l) => !l.inBand);
  // The limit is named only when every level past it lies beyond that edge of the band.
  const beyond = band === null ? false : levels.filter((l) => !l.inBand).every((l) => (side === "ask" ? l.price > BigInt(band) : l.price < BigInt(band)));
  return (
    <div className={`${s.side} ${s[side]}`} role="rowgroup" aria-label={side === "ask" ? "Asks, lowest first" : "Bids, highest first"}>
      {rows.map(({ level: l, total: t }, i) => (
        <div key={l.price.toString()} className={s.rowWrap}>
          {i === boundary && (
            <div className={s.boundary} role="row">
              <span role="cell">
                {beyond ? (
                  <>
                    Trade band limit <Num>{fixed(BigInt(band!), decimals)}</Num>
                  </>
                ) : (
                  "Outside the trade band"
                )}
              </span>
            </div>
          )}
          <div className={s.row} role="row" data-out={(band !== null && !l.inBand) || undefined}>
            <span className={s.depth} style={{ transform: `scaleX(${max ? Number((l.cumulative * 1000n) / max) / 1000 : 0})` }} aria-hidden="true" />
            {l.own && <span className={s.own} title="Includes your order" aria-hidden="true" />}
            <span role="cell" className={s.price}>
              <Num>{fixed(l.price, decimals)}</Num>
              {l.own && <span className="visually-hidden">, includes your order</span>}
            </span>
            <span role="cell">
              <Num>{units(l.qty)}</Num>
            </span>
            <span role="cell">
              <Num>{usdc(t)}</Num>
            </span>
          </div>
        </div>
      ))}
      {hidden > 0 && (
        <div className={s.more} role="row">
          <span role="cell">
            {hidden} more {hidden === 1 ? "level" : "levels"} {side === "ask" ? "above" : "below"}
          </span>
        </div>
      )}
    </div>
  );
}

function Mid({ id, mark, bestAsk, bestBid, decimals }: { id: string; mark: bigint | null; bestAsk: bigint | null; bestBid: bigint | null; decimals: number }) {
  const spread = bestAsk !== null && bestBid !== null ? bestAsk - bestBid : null;
  return (
    <div className={s.mid} role="row" id={id}>
      <span role="cell" className={s.mark}>
        {mark !== null && (
          <>
            <span title={`${price(mark)} (€m)`}>
              <AnimatedNumber text={fixed(mark, decimals)} value={mark} />
            </span>{" "}
            <span className={s.midLabel}>Mark</span>
          </>
        )}
      </span>
      <span role="cell" className={s.spread}>
        {spread === null ? null : spread < 0n ? (
          mark === null ? (
            <>
              Bids and asks overlap by <Num>{fixed(-spread, decimals)}</Num>; they match at the opening
            </>
          ) : (
            <>
              Crossed by <Num>{fixed(-spread, decimals)}</Num>
            </>
          )
        ) : (
          <>
            Spread <Num>{fixed(spread, decimals)}</Num>
            {mark !== null && (
              <>
                {" "}
                (<Num>{percentE6((spread * E6) / mark)}</Num>)
              </>
            )}
          </>
        )}
      </span>
    </div>
  );
}
