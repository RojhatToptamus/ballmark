// The market header (DESIGN.md 10.5): the market's identity and state, the two numbers a trader needs now (trade band,
// open interest) and the rest under Details. The live price is the chart's readout; before the opening the header
// shows the auction's indicative price. Every value comes from GET /state and the market's on-chain parameters.
import { ORDER_FLAG } from "@ballmark/sdk";
import type { MarketState, PublicConfig } from "@ballmark/sdk/api-types";
import { useNow } from "../hooks/useNow";
import { Avatar } from "../identity/Avatar";
import { ago, fullTime, integer, percentBps, percentE6, units, usdc, withSign } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useAuction, useBlockTime, useBook, useLiveMarketState } from "../network/queries";
import { Price, Num } from "../ui/Num";
import { Failure, Skeleton, Stale } from "../ui/states";
import { Tag } from "../ui/Tag";
import { Button } from "../ui/Button";
import { ChevronDown } from "../ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/Popover";
import { Term } from "../ui/Tip";
import { FixingBanner } from "./FixingBanner";
import s from "./MarketHeader.module.css";

export function MarketHeader() {
  const { config } = useNetwork();
  const { query: state, data: st } = useLiveMarketState();
  const c = config.data;
  const status = c && st ? marketStatus(st, c.market.params) : null;
  const player = c?.market.player;
  const pre = st?.phase === "PRE_OPENING";
  const facts = player ? [player.club, player.position, player.fictional ? "Fictional player" : null].filter(Boolean).join(" · ") : null;

  return (
    <div className={s.header}>
      <div className={s.top}>
        <div className={s.identity}>
          {c && player ? <Avatar club={player.club} player={player.name} marketId={c.market.slug} size="lg" /> : <span className={s.avatarSkeleton} />}
          <div className={s.names}>
            <div className={s.nameRow}>
              <h1 className={s.name}>{player ? player.name : <Skeleton width="14ch" />}</h1>
              {status && (status.label === "Open" ? <span className={s.open}>Open</span> : <Tag tone={status.tone === "caution" ? "warning" : status.tone === "negative" ? "negative" : "neutral"}>{status.label}</Tag>)}
            </div>
            <p className={s.facts}>{facts ?? <Skeleton width="28ch" />}</p>
          </div>
        </div>
      </div>

      {/* Before the opening the chart region shows the auction (AuctionPanel): the header names the market only. */}
      {pre ? null : st && c ? <Stats state={st} config={c} /> : state.isError ? null : <StatsSkeleton />}

      {/* A fee on its way (market open) or the walk. A paused oracle keeps its own note beside a fee on its way. */}
      {st && c && (st.phase.startsWith("FIXING_") || (st.phase === "OPEN" && st.activeClaimId !== null)) && (
        <FixingBanner state={st} maxMoveBps={c.market.params.maxMoveBps} />
      )}
      {status?.note && !pre && !st?.phase.startsWith("FIXING_") && (
        <p className={s.note} data-tone={status.tone}>
          {status.note}
        </p>
      )}
      {st?.phase === "OPEN" && <OpeningNote mark={st.markPrice} />}
      {st ? <Stale error={state.isError ? state.error : null} /> : state.isError && <Failure title="Market state unavailable" error={state.error} compact />}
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
    <div className={s.statsRow}>
    <dl className={s.stats}>
      {traded && (
        <>
          <div className={s.stat}>
            <dt>
              <Term definition={`Trades execute only within ${percentBps(p.maxMoveBps)} of the mark. Orders outside the band rest until the mark comes closer.`}>Trade band</Term>
            </dt>
            <dd>
              <Price value={BigInt(st.band.low)} /> – <Price value={BigInt(st.band.high)} />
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
      The market opened at <Price value={m} />. Auction orders do not fill by themselves: resting orders for{" "}
      <Num>{units(qty, "floor")}</Num> units fill at this price now, and a market order takes them.
    </p>
  );
}
