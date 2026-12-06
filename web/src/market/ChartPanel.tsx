// The mark over time from indexed oracle updates (GET /history/mark). Every point is a confirmed UpdateOracle; nothing
// is interpolated or seeded. Header: title and range. Readout (fixed height): the price large, the change over the
// window secondary, the time quiet; it follows the crosshair. The window is fitted to the real data; when the history
// is shorter than the range, the readout says where it starts. States: loading, no history, one update, error.
import type { MarkPoint, TransferClaimView } from "@ballmark/sdk/api-types";
import { lazy, type ReactNode, Suspense, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { useNow } from "../hooks/useNow";
import { absolute, changePercentE6, usdMillions, fullTime, integer, price } from "../lib/format";
import { pricedInEur } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useFixings, useHealth, useMarketState, useMarkHistory } from "../network/queries";
import { claimLabel } from "../pages/claims";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import { Num } from "../ui/Num";
import { Segmented } from "../ui/Segmented";
import { Delayed, Empty, Failure, Skeleton, Stale } from "../ui/states";
import { InfoTip } from "../ui/Tip";
import { AuctionPanel } from "./AuctionPanel";
import type { ChartMarker, Direction, Hover, Range } from "./MarkChart";
import s from "./ChartPanel.module.css";

const MarkChart = lazy(() => import("./MarkChart"));

/** History counts as delayed when the indexer is this many slots behind the chain (about a minute). */
const LAG_SLOTS = 150;
const SECONDS: Record<Exclude<Range, "All">, number> = { "1H": 3_600, "1D": 86_400, "1W": 604_800, "1M": 2_592_000 };
type Timed = MarkPoint & { blockTime: number };

function chartMarkers(points: Timed[], claims: TransferClaimView[]): ChartMarker[] {
  const out: ChartMarker[] = [];
  const opening = points.find((p) => p.kind === "opening");
  if (opening) out.push({ id: "opening", time: opening.blockTime, price: Number(opening.price) / 1e6, kind: "opening", text: `Opening at ${usdMillions(BigInt(opening.price))}, ${fullTime(opening.blockTime * 1000)}` });
  for (const c of claims) {
    const start = c.execution?.startedSlot;
    if (start === null || start === undefined) continue;
    const first = points.find((p) => p.slot >= start);
    if (first) out.push({ id: c.id, time: first.blockTime, price: Number(first.price) / 1e6, kind: "fixing", text: `Transfer ${usdMillions(BigInt(c.feeUsd))}, ${claimLabel[c.status].toLowerCase()}. Started ${fullTime(first.blockTime * 1000)}. Select to open it.` });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** A tiny store for the crosshair, so only the readout re-renders while the pointer moves. */
function hoverStore() {
  let value: Hover | null = null;
  const subs = new Set<() => void>();
  return {
    set: (v: Hover | null) => {
      if (v?.time === value?.time && v?.value === value?.value) return;
      value = v;
      for (const f of subs) f();
    },
    get: () => value,
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}

export function ChartPanel() {
  const history = useMarkHistory();
  const fixings = useFixings();
  const lag = useHealth().data?.indexer.lagSlots ?? null;
  const { network, config } = useNetwork();
  const navigate = useNavigate();
  const state = useMarketState().data;
  const bandWidth = state ? (Number(state.band.high) - Number(state.band.low)) / 1e6 : null;
  const [range, setRange] = useState<Range>("1D");
  const store = useMemo(hoverStore, []);
  // Points without a block time cannot be placed on a time axis; one point per second (the last) is kept. Updates
  // before the first opening carry the deployment's placeholder mark, which nobody traded: the line starts at the
  // opening. When the indexed history does not reach back to the opening, every point is kept.
  const points = useMemo(() => {
    const all = history.data?.points ?? [];
    const opening = all.findIndex((p) => p.kind === "opening");
    const bySecond = new Map<number, Timed>();
    for (const p of opening > 0 ? all.slice(opening) : all) if (p.blockTime !== null) bySecond.set(p.blockTime, p as Timed);
    return [...bySecond.values()];
  }, [history.data]);
  const markers = useMemo(() => chartMarkers(points, fixings.data ?? []), [points, fixings.data]);
  const win = useMemo(() => fitWindow(points, range), [points, range]);
  const onMarkerClick = useCallback((id: string) => id !== "opening" && navigate(`/transfers/${encodeURIComponent(id)}`), [navigate]);

  const empty = !history.data ? null : points.length === 0;
  // the operator runs activity bots here (GET /config operatorAccounts): said once, under the chart
  const bots = (config.data?.operatorAccounts ?? []).some((a) => a.role === "activity-bot");
  if (state?.phase === "PRE_OPENING") return <AuctionPanel />;
  // "Mark" is the price's label and sits beside the value (DESIGN.md 10.5).
  const markLabel = (
    <div className={s.heading}>
      <h2 className={s.title}>Mark</h2>
      <InfoTip label="About the mark">
        The price every position is valued at, as a transfer fee{state ? ` (${price(BigInt(state.markPrice))} = ${usdMillions(BigInt(state.markPrice))})` : ""}. It comes from this market's own trades and moves to the official fee when a transfer is approved. It is not a valuation. Every point is a confirmed oracle update, in your time zone; the line moves in steps because the mark holds until the next update.
        {network?.kind === "test" && network.name === "localnet" && " On a local validator, history starts when the operator began indexing."}
      </InfoTip>
    </div>
  );
  return (
    <div className={s.root}>
      {win ? <Readout store={store} win={win} range={range} single={points.length === 1} label={markLabel} /> : <ReadoutPlaceholder failed={history.isError && !history.data} label={markLabel} />}

      <div className={s.canvas}>
        {win ? (
          <Suspense fallback={<div className={s.skeleton} aria-hidden="true" />}>
            <MarkChart points={points} from={win.from} to={win.to} direction={win.direction} markers={markers} onMarkerClick={onMarkerClick} onHover={store.set} bandWidth={bandWidth} />
          </Suspense>
        ) : history.isError && !history.data ? (
          <Failure title="Price history unavailable" fill error={history.error} />
        ) : empty ? (
          <Empty title="No price history yet" fill>
            Every point on this chart is a confirmed oracle update. None has been indexed yet.
          </Empty>
        ) : (
          <div className={s.skeleton} aria-busy="true" />
        )}
      </div>
      <div className={s.bottom}>
        <Segmented<Range> size="sm" variant="quiet" label="Time range" value={range} onChange={setRange} options={(["1H", "1D", "1W", "1M", "All"] as const).map((r) => ({ value: r, label: r }))} />
      </div>
      <div className={s.status}>
        {history.data && <Stale error={history.isError ? history.error : null} />}
        {history.data && !history.isError && lag !== null && lag > LAG_SLOTS && <Delayed>Price history is {integer(lag)} slots behind the chain.</Delayed>}
        {config.data?.market.player.fictional && <p className={s.note}>Fictional player. Arbitrary starting price, not a valuation.</p>}
        {config.data && pricedInEur(config.data) && <p className={s.note}>Priced in EUR: this market was created before Ballmark moved to US dollars, so its prices and fees are millions of euros.</p>}
        {bots && <p className={s.note}>Simulated activity: the operator's test bots also trade on this market. Their fills are marked in Trades.</p>}
      </div>
    </div>
  );
}

interface Window { from: number; to: number; first: number; reference: number; last: { value: number; time: number }; lastE6: bigint; direction: Direction; starts: number | null }

/**
 * The visible window for a range, fitted to the data: from the later of the range's start and the first update, to
 * the latest update. The reference for the change is the mark in effect at the window's start (the last update at or
 * before it). `starts` is set when the history is shorter than the range.
 */
function fitWindow(points: Timed[], range: Range): Window | null {
  if (points.length === 0) return null;
  const first = points[0].blockTime, lastP = points[points.length - 1];
  const to = lastP.blockTime;
  const want = range === "All" ? first : to - SECONDS[range];
  const from = Math.max(first, want);
  const ref = points.filter((p) => p.blockTime <= from).at(-1) ?? points[0];
  const reference = Number(ref.price) / 1e6, value = Number(lastP.price) / 1e6;
  return {
    from, to, first, reference,
    last: { value, time: to },
    lastE6: BigInt(lastP.price),
    direction: value > reference ? "up" : value < reference ? "down" : "flat",
    starts: range !== "All" && first > want ? first : null,
  };
}

/** The price large, the change over the window secondary, the time quiet. It follows the crosshair. */
function Readout({ store, win, range, single, label }: { store: ReturnType<typeof hoverStore>; win: Window; range: Range; single: boolean; label: ReactNode }) {
  const hover = useSyncExternalStore(store.subscribe, store.get);
  const now = useNow(60_000);
  const shown = hover ?? win.last;
  const ratio = win.reference > 0 ? BigInt(Math.round(((shown.value - win.reference) / win.reference) * 1e6)) : 0n;
  // With history shorter than the range, "History starts" names the reference, so the change carries no label of its own.
  const span = range === "All" ? `since ${absolute(win.from * 1000, now)}` : win.starts !== null ? null : range;
  return (
    <div className={s.readout} aria-live="off">
      <div className={s.priceLine}>
        <p className={s.readPrice} data-testid="mark" title={hover ? undefined : `${price(win.lastE6)} ($m)`}>
          {/* The crosshair's value uses the same box as the live value, triangle slot included, so the label beside it
              never moves when the pointer enters or leaves the chart. It does not roll. */}
          {hover ? <AnimatedNumber key="hover" text={usdMillions(BigInt(Math.round(shown.value * 1e6)))} value={shown.value} indicator still /> : <AnimatedNumber key="live" text={usdMillions(win.lastE6)} value={win.lastE6} indicator />}
        </p>
        {label}
      </div>
      <p className={s.readMeta}>
        {single ? (
          <span>One oracle update so far</span>
        ) : (
          <span className={ratio > 0n ? s.up : ratio < 0n ? s.down : s.flat}>
            {/* A fixed width, so the time after it stays in place when the change has no sign (0.00%) or fewer digits. */}
            <span className={s.change}>
              <Num>{changePercentE6(ratio)}</Num>
            </span>
            {span && <span className={s.span}> {span}</span>}
          </span>
        )}
        <time className={s.readTime} dateTime={new Date(shown.time * 1000).toISOString()}>
          {fullTime(shown.time * 1000)}
        </time>
        {win.starts !== null && <span className={s.starts}>History starts {absolute(win.starts * 1000, now)}</span>}
      </p>
    </div>
  );
}

function ReadoutPlaceholder({ failed, label }: { failed: boolean; label: ReactNode }) {
  return (
    <div className={s.readout}>
      <div className={s.priceLine}>
        <p className={s.readPrice} aria-hidden="true">{failed ? "—" : <Skeleton width="6ch" />}</p>
        {label}
      </div>
      <p className={s.readMeta} aria-hidden="true">{failed ? " " : <Skeleton width="24ch" />}</p>
    </div>
  );
}
