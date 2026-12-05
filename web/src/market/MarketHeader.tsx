// The market header (DESIGN.md 10.5): the market's identity and state, the two numbers a trader needs now (trade band,
// open interest) and the rest under Details. The live price is the chart's readout; before the opening the header
// shows the auction's indicative price. Every value comes from GET /state and the market's on-chain parameters.
import { ORDER_FLAG } from "@ballmark/sdk";
import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { useNow } from "../hooks/useNow";
import { Avatar } from "../identity/Avatar";
import { describeFailure } from "../lib/failure";
import { ago, DASH, eurMillions, fullTime, integer, percentBps, percentE6, price, units, usdc, withSign } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useAuction, useBlockTime, useBook, useLiveMarketState } from "../network/queries";
import { Eur, Num } from "../ui/Num";
import { Delayed, Skeleton } from "../ui/states";
import { Tag } from "../ui/Tag";
import { Button } from "../ui/Button";
import { ChevronDown } from "../ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/Popover";
import { Term } from "../ui/Tip";
import { FixingBanner } from "./FixingBanner";
import s from "./MarketHeader.module.css";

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
        {st?.phase === "PRE_OPENING" && (
          <div className={s.price}>
            <OpeningHeadline />
          </div>
        )}
      </div>

      {st && c ? <Stats state={st} config={c} /> : state.isError ? null : <StatsSkeleton />}

      {/* A fee on its way (market open) or the walk. A paused oracle keeps its own note beside a fee on its way. */}
      {st && c && (st.phase.startsWith("FIXING_") || (st.phase === "OPEN" && st.activeClaimId !== null)) && (
        <FixingBanner state={st} maxMoveBps={c.market.params.maxMoveBps} />
      )}
      {status?.note && !st?.phase.startsWith("FIXING_") && (
        <p className={s.note} data-tone={status.tone}>
          {status.note}
        </p>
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

function Stats({ state: st, config: c }: { state: MarketState; config: PublicConfig }) {
  const p = c.market.params;
  const oi = BigInt(st.oiLong);
  const reduceOnly = st.maxOi === "1";
  const premium = BigInt(st.premiumE6);
  // Before the opening the mark is the deployment's placeholder, not a traded price: mark, band and premium are hidden.
  const traded = st.phase !== "PRE_OPENING";
  return (
    <div className={s.statsRow}>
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
      {reduceOnly && (
        <div className={s.stat}>
          <dt>New positions</dt>
          <dd>Off</dd>
        </div>
      )}
    </dl>
      <div className={s.more}>
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost">
              Details <ChevronDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent label="Market details" align="start">
            <dl className={s.details}>
              <div>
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
                <div>
                  <dt>
                    <Term definition="How far recent opening trades executed from the mark, on average. The oracle moves the mark toward it gradually.">Premium</Term>
                  </dt>
                  <dd>
                    <Num>{withSign(premium, percentE6(premium))}</Num>
                  </dd>
                </div>
              )}
              <div>
                <dt>
                  <Term definition={`Oracle update at slot ${integer(st.lastOracleSlot)}. New positions and liquidations pause after ${integer(p.maxStalenessSlots)} slots without an update.`}>Last update</Term>
                </dt>
                <dd>
                  <OracleAge slot={st.lastOracleSlot} ageSlots={st.oracleAgeSlots} />
                </dd>
              </div>
            </dl>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <dl className={s.stats} aria-hidden="true">
      {["Trade band", "Open interest"].map((l) => (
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
