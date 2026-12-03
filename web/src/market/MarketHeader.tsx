// Price and market state, top left: player, state badge, the mark as an implied transfer value, and the
// numbers that explain it. Every value comes from GET /state and the market's on-chain parameters.
import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { useEffect, useRef, useState } from "react";
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, eurMillions, fullTime, integer, percentBps, percentE6, price, units, usdc, withSign } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useBlockTime, useMarketState } from "../network/queries";
import { StateBadge } from "../ui/Badge";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { Num } from "../ui/Num";
import { Failure, Skeleton } from "../ui/states";
import { Term } from "../ui/Tip";
import s from "./MarketHeader.module.css";

export function MarketHeader() {
  const { config } = useNetwork();
  const state = useMarketState();
  const c = config.data;
  const st = state.data;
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
          <Headline mark={BigInt(st.markPrice)} />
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

      {status?.note && (
        <p className={s.note} data-tone={status.tone}>
          {status.note}
        </p>
      )}
      {st && state.isError && (
        <p className={s.delayed} role="status">
          {describeFailure(state.error)} The values shown are from the last successful read.
        </p>
      )}
    </div>
  );
}

/** The mark as "€5.00m". A change flashes the side tint for 400 ms and leaves an arrow showing its direction. */
function Headline({ mark }: { mark: bigint }) {
  const previous = useRef(mark);
  const [direction, setDirection] = useState<"up" | "down" | null>(null);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (mark === previous.current) return;
    setDirection(mark > previous.current ? "up" : "down");
    setFlash((n) => n + 1);
    previous.current = mark;
  }, [mark]);

  return (
    <div className={s.priceRow}>
      <span className={s.price} data-direction={direction ?? undefined} key={flash} title={price(mark)}>
        <Num>{eurMillions(mark)}</Num>
        {direction === "up" && <ArrowUp size={20} className={s.arrow} />}
        {direction === "down" && <ArrowDown size={20} className={s.arrow} />}
        {direction && <span className="visually-hidden">{direction === "up" ? "up" : "down"} at the last oracle update</span>}
      </span>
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
  return (
    <dl className={s.stats}>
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
          <Term definition={`Trades execute only within ${percentBps(p.maxMoveBps)} of the mark. Orders outside the band rest until the mark comes closer.`}>Trade band</Term>
        </dt>
        <dd>
          <Num>{`${price(BigInt(st.band.low), 4)}\u2013${price(BigInt(st.band.high), 4)}`}</Num>
        </dd>
      </div>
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
      <div className={s.stat}>
        <dt>
          <Term definition="How far recent opening trades executed from the mark, on average. The guardian moves the mark toward it gradually.">Premium</Term>
        </dt>
        <dd>
          <Num>{withSign(premium, percentE6(premium))}</Num>
        </dd>
      </div>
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
