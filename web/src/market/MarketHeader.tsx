// Price and market state, top left: player, state badge, the mark as an implied transfer value, and the
// numbers that explain it. Every value comes from GET /state and the market's on-chain parameters.
import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { useEffect, useRef, useState } from "react";
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, changePercentE6, DASH, eurMillions, MINUS, fullTime, integer, percentBps, percentE6, price, units, usdc, withSign } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { ORDER_FLAG } from "@ballmark/sdk";
import { useAuction, useBlockTime, useBook, useLiveMarketState } from "../network/queries";
import { StateBadge } from "../ui/Badge";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { Num } from "../ui/Num";
import { Failure, Skeleton } from "../ui/states";
import { Term, Tip } from "../ui/Tip";
import { FixingBanner } from "./FixingBanner";
import s from "./MarketHeader.module.css";

export function MarketHeader() {
  const { config } = useNetwork();
  const { query: state, data: st, fromChain } = useLiveMarketState();
  const c = config.data;
  const status = c && st ? marketStatus(st, c.market.params) : null;
  const meta = c ? [c.market.player.club, c.market.player.position].filter(Boolean).join(", ") : "";

  return (
    <div className={s.header}>
      <div className={s.identity}>
        <h1 className={s.name}>{c ? c.market.player.name : <Skeleton width={200} height={24} />}</h1>
        {status && <StateBadge tone={status.tone}>{status.label}</StateBadge>}
      </div>
      {meta && <p className={s.meta}>{meta}</p>}

      {st && c ? (
        <>
          {st.phase === "PRE_OPENING" ? <OpeningHeadline /> : <Headline mark={BigInt(st.markPrice)} oracleSlot={st.lastOracleSlot} />}
          <Stats state={st} config={c} />
        </>
      ) : state.isError ? (
        <Failure title="Market state unavailable" compact>
          {describeFailure(state.error)}
        </Failure>
      ) : (
        <div className={s.loading} aria-busy="true">
          <Skeleton width={180} height={40} />
          <Skeleton width={420} height={36} />
        </div>
      )}

      {st && c && st.phase.startsWith("FIXING_") ? (
        <FixingBanner state={st} maxMoveBps={c.market.params.maxMoveBps} />
      ) : (
        status?.note && (
          <p className={s.note} data-tone={status.tone}>
            {status.note}
          </p>
        )
      )}
      {st?.phase === "PRE_OPENING" && <AuctionLine />}
      {st?.phase === "OPEN" && <OpeningNote mark={st.markPrice} />}
      {st && state.isError && (
        <p className={s.delayed} role="status">
          {describeFailure(state.error)}{" "}
          {fromChain
            ? "The mark, the band, open interest and the oracle age are read from the chain. The market phase is from the last successful read."
            : "The values shown are from the last successful read."}
        </p>
      )}
    </div>
  );
}

interface MarkChange {
  /** The mark this page saw before the latest change, and the oracle slot it was set in. */
  from: bigint;
  fromSlot: number;
}

/**
 * The latest change of the mark that this page observed. Null until the page has seen two different marks: a
 * reference it did not see is unknown, so no direction is shown.
 */
function useMarkChange(mark: bigint, oracleSlot: number): MarkChange | null {
  const last = useRef<{ mark: bigint; slot: number } | null>(null);
  const [change, setChange] = useState<MarkChange | null>(null);
  useEffect(() => {
    const prev = last.current;
    if (prev && prev.mark !== mark) setChange({ from: prev.mark, fromSlot: prev.slot });
    last.current = { mark, slot: oracleSlot };
  }, [mark, oracleSlot]);
  return change;
}

/** The mark as "€5.00m". A change flashes the side tint for 400 ms; the arrow and percentage name their reference. */
function Headline({ mark, oracleSlot }: { mark: bigint; oracleSlot: number }) {
  const change = useMarkChange(mark, oracleSlot);
  const delta = change ? mark - change.from : 0n;
  const direction = delta > 0n ? "up" : delta < 0n ? "down" : null;
  const ratio = change && change.from > 0n ? (delta * 1_000_000n) / change.from : null;
  // A move smaller than one millionth of the mark still has a direction; say how small it is.
  const pct = ratio === null ? null : ratio === 0n ? `${delta > 0n ? "+" : MINUS}<0.0001%` : changePercentE6(ratio);
  const reference = change ? `${direction === "up" ? "Up" : "Down"} from ${price(change.from)}, the mark this page showed before the last change (set at slot ${integer(change.fromSlot)}).` : "";

  return (
    <div className={s.priceRow}>
      <span className={s.price} data-direction={direction ?? undefined} key={change ? `${change.fromSlot}:${mark}` : "initial"} title={price(mark)}>
        <Num>{eurMillions(mark)}</Num>
      </span>
      {direction && pct && (
        <Tip content={reference}>
          <button type="button" className={s.change} data-direction={direction} aria-label={`${pct}. ${reference}`}>
            {direction === "up" ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
            <Num>{pct}</Num>
          </button>
        </Tip>
      )}
      <span className={s.priceLabel}>
        <Term definition={`The mark as a transfer fee: ${price(mark)} = ${eurMillions(mark)}. It comes from this market's own trades and moves to the official fee when a transfer is approved. It is not a valuation.`}>
          Implied transfer value
        </Term>
      </span>
    </div>
  );
}

function Stats({ state: st, config: c }: { state: MarketState; config: PublicConfig }) {
  const p = c.market.params;
  const oi = BigInt(st.oiLong);
  const reduceOnly = st.maxOi === "1";
  const premium = BigInt(st.premiumE6);
  // Before the opening the mark is the deployment's placeholder, not a traded price: mark, band and premium are hidden.
  const traded = st.phase !== "PRE_OPENING";
  return (
    <dl className={s.stats}>
      {traded && (
        <>
          <div className={s.stat}>
            <dt>
              <Term definition="The price every position is valued at. 1.000000 is €1 million of transfer fee.">Mark</Term>
            </dt>
            <dd>
              <Num>{price(BigInt(st.markPrice))}</Num>
            </dd>
          </div>
          <div className={s.stat}>
            <dt>
              <Term definition={`Trades in this app execute only within ${percentBps(p.maxMoveBps)} of the mark. Orders outside the band rest until the mark comes closer.`}>Trade band</Term>
            </dt>
            <dd>
              <Num>{`${price(BigInt(st.band.low), 4)}\u2013${price(BigInt(st.band.high), 4)}`}</Num>
            </dd>
          </div>
        </>
      )}
      <div className={s.stat}>
        <dt>
          <Term definition="Total size of open long positions, which equals the open short size.">Open interest</Term>
        </dt>
        <dd>
          <Num>{units(oi)}</Num> units
        </dd>
      </div>
      <div className={s.stat}>
        <dt>
          <Term definition={`Largest open interest the market accepts: ${usdc(BigInt(c.oiCapUsdc))} USDC divided by the mark. The guardian turns new positions off (a cap of one millionth of a unit) before the opening and during a transfer fixing.`}>
            Cap
          </Term>
        </dt>
        <dd>
          {reduceOnly ? (
            "New positions off"
          ) : (
            <>
              <Num>{units(BigInt(st.maxOi), "floor")}</Num> units
            </>
          )}
        </dd>
      </div>
      {traded && (
        <div className={s.stat}>
          <dt>
            <Term definition="How far recent opening trades executed from the mark, on average. The guardian moves the mark toward it gradually.">Premium</Term>
          </dt>
          <dd>
            <Num>{withSign(premium, percentE6(premium))}</Num>
          </dd>
        </div>
      )}
      <div className={s.stat}>
        <dt>
          <Term definition={`Slot ${integer(st.lastOracleSlot)}. New positions and liquidations pause after ${integer(p.maxStalenessSlots)} slots without an update.`}>Oracle update</Term>
        </dt>
        <dd>
          <OracleAge slot={st.lastOracleSlot} ageSlots={st.oracleAgeSlots} />
        </dd>
      </div>
    </dl>
  );
}

function OracleAge({ slot, ageSlots }: { slot: number; ageSlots: number }) {
  const now = useNow();
  const time = useBlockTime(slot).data;
  if (time == null)
    return (
      <>
        <Num>{integer(ageSlots)}</Num> slots ago
      </>
    );
  return (
    <time dateTime={new Date(time * 1000).toISOString()} title={fullTime(time * 1000)}>
      <Num>{ago(time * 1000, now)}</Num>
    </time>
  );
}

/** Before the opening the headline is the auction's indicative price; the market has no traded price yet. */
function OpeningHeadline() {
  const indicative = useAuction().data?.indicativePrice ?? null;
  return (
    <div className={s.priceRow}>
      <span className={s.price} title={indicative ? price(BigInt(indicative)) : undefined}>
        <Num>{indicative ? eurMillions(BigInt(indicative)) : DASH}</Num>
      </span>
      <span className={s.priceLabel}>
        <Term definition="The price at which the opening auction matches the most quantity now, from the resting orders. The operator opens the market at the auction price. Until then the market has no traded price.">
          Indicative opening price
        </Term>
      </span>
    </div>
  );
}

/** Before the opening: how much the resting orders match at the indicative price. */
function AuctionLine() {
  const auction = useAuction().data;
  if (!auction?.preOpening) return null;
  return (
    <p className={s.auction}>
      {auction.indicativePrice ? (
        <>
          At the indicative opening price, <Num>{units(BigInt(auction.matchedQty), "floor")}</Num> units of resting orders match.
        </>
      ) : (
        "Bids and asks do not cross yet, so there is no indicative opening price."
      )}
    </p>
  );
}

/**
 * Right after the opening, while the mark is still the auction price: auction orders do not fill by themselves.
 * Orders flagged to fill at the mark that cross it can be taken now at that price.
 */
function OpeningNote({ mark }: { mark: string }) {
  const auction = useAuction().data;
  const book = useBook().data;
  if (!auction?.openingPrice || auction.openingPrice !== mark || !book) return null;
  const m = BigInt(mark);
  const qty = book.orders
    .filter((o) => o.flags & ORDER_FLAG.PRICE_IMPROVE && (o.side === "bid" ? BigInt(o.price) >= m : BigInt(o.price) <= m))
    .reduce((sum, o) => sum + BigInt(o.qty), 0n);
  if (qty === 0n) return null;
  return (
    <p className={s.auction}>
      The market opened at <Num>{price(m, 4)}</Num>. Auction orders do not fill by themselves: resting orders for{" "}
      <Num>{units(qty, "floor")}</Num> units fill at this price now, and a market order takes them.
    </p>
  );
}
