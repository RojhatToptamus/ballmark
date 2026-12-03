// The market header (DESIGN.md 10.5): the market's identity and state, the mark as a transfer fee, and the numbers
// that explain it. Every value comes from GET /state, indexed history and the market's on-chain parameters.
import { ORDER_FLAG } from "@ballmark/sdk";
import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { useNow } from "../hooks/useNow";
import { Avatar } from "../identity/Avatar";
import { describeFailure } from "../lib/failure";
import { ago, changePercentE6, DASH, eurMillions, fullTime, integer, percentBps, percentE6, price, units, usdc, withSign } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useAuction, useBlockTime, useBook, useLiveMarketState, useMarkHistory } from "../network/queries";
import { Eur, Num } from "../ui/Num";
import { Delayed, Skeleton } from "../ui/states";
import { Tag } from "../ui/Tag";
import { Term } from "../ui/Tip";
import { FixingBanner } from "./FixingBanner";
import s from "./MarketHeader.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

export function MarketHeader() {
  const { config } = useNetwork();
  const { query: state, data: st, fromChain } = useLiveMarketState();
  const c = config.data;
  const status = c && st ? marketStatus(st, c.market.params) : null;
  const player = c?.market.player;
  const facts = player ? [player.club, player.position, player.fictional ? "Fictional player" : null].filter(Boolean).join(" · ") : null;

  return (
    <div className={s.header}>
      <div className={s.top}>
        <div className={s.identity}>
          {c && player ? <Avatar club={player.club} player={player.name} marketId={c.market.id} size="lg" /> : <span className={s.avatarSkeleton} />}
          <div className={s.names}>
            <div className={s.nameRow}>
              <h1 className={s.name}>{player ? player.name : <Skeleton width="14ch" />}</h1>
              {status && (status.label === "Open" ? <span className={s.open}>Open</span> : <Tag tone={status.tone === "caution" ? "warning" : status.tone === "negative" ? "negative" : "neutral"}>{status.label}</Tag>)}
            </div>
            <p className={s.facts}>{facts ?? <Skeleton width="28ch" />}</p>
          </div>
        </div>
        <div className={s.price}>{st && c ? st.phase === "PRE_OPENING" ? <OpeningHeadline /> : <Headline mark={BigInt(st.markPrice)} /> : <HeadlineSkeleton failed={state.isError} />}</div>
      </div>

      {st && c ? <Stats state={st} config={c} /> : state.isError ? null : <StatsSkeleton />}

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
      {state.isError && (
        <Delayed>
          {!st && "Market state unavailable. "}
          {describeFailure(state.error)}{" "}
          {st && (fromChain ? "The mark, the band, open interest and the oracle age are read from the chain. The market phase is from the last successful read." : "The values shown are from the last successful read.")}
        </Delayed>
      )}
    </div>
  );
}

/**
 * The change of the mark against a reference every viewer shares, read from indexed history: the point 24 hours
 * ago when the history covers a day, otherwise the first indexed point, named by its local time. Null without at
 * least one earlier point.
 */
function useMarkChange(mark: bigint): { ratio: bigint; label: string; reference: bigint } | null {
  const points = useMarkHistory().data?.points;
  const now = useNow(60_000);
  if (!points?.length) return null;
  const dayAgo = Math.floor(now / 1000) - 86_400;
  const first = points.find((p) => p.blockTime !== null);
  if (!first || first.blockTime === null) return null;
  let ref = first, label: string;
  if (first.blockTime <= dayAgo) {
    ref = points.filter((p) => p.blockTime !== null && p.blockTime <= dayAgo).at(-1)!;
    label = "24h";
  } else {
    const sameDay = new Date(first.blockTime * 1000).toDateString() === new Date(now).toDateString();
    label = `since ${new Intl.DateTimeFormat("en-GB", sameDay ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(first.blockTime * 1000)}`;
  }
  const reference = BigInt(ref.price);
  return reference > 0n ? { ratio: ((mark - reference) * 1_000_000n) / reference, label, reference } : null;
}

const MARK_DEFINITION = (mark: bigint) =>
  `The price every position is valued at, as a transfer fee: ${price(mark)} = ${eurMillions(mark)}. It comes from this market's own trades and moves to the official fee when a transfer is approved. It is not a valuation.`;

function Headline({ mark }: { mark: bigint }) {
  const change = useMarkChange(mark);
  const direction = change ? (change.ratio > 0n ? "up" : change.ratio < 0n ? "down" : null) : null;
  return (
    <>
      <p className={s.priceValue} title={`${price(mark)} (€m)`}>
        <AnimatedNumber text={eurMillions(mark)} value={mark} indicator />
      </p>
      <p className={s.priceLine}>
        <span className={s.priceLabel}>
          <Term definition={MARK_DEFINITION(mark)}>Mark</Term>
        </span>
        <span className={s.exact} data-testid="mark-exact">
          <Num>{price(mark)}</Num>
        </span>
        <span className={s.change} data-direction={direction ?? undefined} title={change ? `Against ${price(change.reference)} (€m), from indexed oracle updates.` : undefined}>
          {change ? (
            <>
              <AnimatedNumber text={changePercentE6(change.ratio)} value={change.ratio} /> {change.label}
            </>
          ) : (
            " "
          )}
        </span>
      </p>
    </>
  );
}

/** Before the opening the headline is the auction's indicative price; the market has no traded price yet. */
function OpeningHeadline() {
  const auction = useAuction();
  const indicative = auction.data?.indicativePrice ?? null;
  return (
    <>
      <p className={s.priceValue} title={indicative ? price(BigInt(indicative)) : undefined}>
        {auction.isPending ? <Skeleton width="5ch" /> : <Num>{indicative ? eurMillions(BigInt(indicative)) : DASH}</Num>}
      </p>
      <p className={s.priceLine}>
        <span className={s.priceLabel}>
          <Term definition="The price at which the opening auction matches the most size now, from the resting orders. The operator opens the market at the auction price. Until then the market has no traded price.">
            Indicative opening price
          </Term>
        </span>
      </p>
    </>
  );
}

function HeadlineSkeleton({ failed }: { failed: boolean }) {
  return (
    <>
      <p className={s.priceValue}>{failed ? DASH : <Skeleton width="5ch" />}</p>
      <p className={s.priceLine}>
        <Skeleton width="12ch" />
      </p>
    </>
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
              <Term definition={`Trades execute only within ${percentBps(p.maxMoveBps)} of the mark. Orders outside the band rest until the mark comes closer.`}>Trade band</Term>
            </dt>
            <dd>
              <Eur value={BigInt(st.band.low)} /> – <Eur value={BigInt(st.band.high)} />
            </dd>
          </div>
        </>
      )}
      <div className={s.stat}>
        <dt>
          <Term definition="Total size of open long positions. It equals the total size of open shorts.">Open interest</Term>
        </dt>
        <dd>
          <Num>{units(oi)}</Num> units
        </dd>
      </div>
      <div className={s.stat}>
        <dt>
          <Term definition={`Largest open interest the market accepts: ${usdc(BigInt(c.oiCapUsdc))} USDC divided by the mark. The operator's service turns new positions off (a cap of one millionth of a unit) before the opening and during a transfer fixing.`}>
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
            <Term definition="How far recent opening trades executed from the mark, on average. The oracle moves the mark toward it gradually.">Premium</Term>
          </dt>
          <dd>
            <Num>{withSign(premium, percentE6(premium))}</Num>
          </dd>
        </div>
      )}
      <div className={s.stat}>
        <dt>Last update</dt>
        <dd title={`Oracle update at slot ${integer(st.lastOracleSlot)}. New positions and liquidations pause after ${integer(p.maxStalenessSlots)} slots without an update.`}>
          <OracleAge slot={st.lastOracleSlot} ageSlots={st.oracleAgeSlots} />
        </dd>
      </div>
    </dl>
  );
}

function StatsSkeleton() {
  return (
    <dl className={s.stats} aria-hidden="true">
      {["Trade band", "Open interest", "Cap", "Premium", "Last update"].map((l) => (
        <div key={l} className={s.stat}>
          <dt>{l}</dt>
          <dd>
            <Skeleton width="9ch" />
          </dd>
        </div>
      ))}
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
      {ago(time * 1000, now)}
    </time>
  );
}

/** Before the opening: how much the resting orders match at the indicative price. */
function AuctionLine() {
  const { data: auction, isPending } = useAuction();
  // Held with a skeleton line while the auction loads, so the page below does not move when it arrives.
  if (isPending) return <Skeleton width="min(56ch, 100%)" className={`${s.note} ${s.noteSkeleton}`} />;
  if (!auction?.preOpening) return null;
  return (
    <p className={s.note}>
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
    <p className={s.note}>
      The market opened at <Eur value={m} />. Auction orders do not fill by themselves: resting orders for{" "}
      <Num>{units(qty, "floor")}</Num> units fill at this price now, and a market order takes them.
    </p>
  );
}
