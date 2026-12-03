// Mark price over time from indexed oracle updates (GET /history/mark). Every point is a confirmed
// UpdateOracle; nothing is interpolated or seeded. Without history the chart says why it is empty. The opening and
// each transfer fixing are marked on the oracle update that carried them, and linked to their claim.
import type { MarkPoint, TransferClaimView } from "@ballmark/sdk/api-types";
import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { describeFailure } from "../lib/failure";
import { eurMillions, integer } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useFixings, useHealth, useMarketState, useMarkHistory } from "../network/queries";
import { claimLabel } from "../pages/claims";
import { Segmented } from "../ui/Segmented";
import { Delayed, Empty, Failure, Skeleton } from "../ui/states";
import { InfoTip } from "../ui/Tip";
import { usePrecision } from "./precision";
import s from "./ChartPanel.module.css";
import type { ChartMarker, Range } from "./MarkChart";

const MarkChart = lazy(() => import("./MarkChart"));

/** History counts as delayed when the indexer is this many slots behind the chain (about a minute). */
const LAG_SLOTS = 150;

function chartMarkers(points: MarkPoint[], claims: TransferClaimView[]): ChartMarker[] {
  const out: ChartMarker[] = [];
  const opening = points.find((p) => p.kind === "opening");
  if (opening) out.push({ id: "opening", time: opening.blockTime!, kind: "opening", text: `Opening at ${eurMillions(BigInt(opening.price))}` });
  for (const c of claims) {
    const start = c.execution?.startedSlot;
    if (start === null || start === undefined) continue;
    const first = points.find((p) => p.slot >= start);
    if (first) out.push({ id: c.id, time: first.blockTime!, kind: "fixing", text: `Transfer ${eurMillions(BigInt(c.feeEur))}` });
  }
  return out.sort((a, b) => a.time - b.time);
}

export function ChartPanel() {
  const history = useMarkHistory();
  const fixings = useFixings();
  const lag = useHealth().data?.indexer.lagSlots ?? null;
  const { network } = useNetwork();
  const navigate = useNavigate();
  const state = useMarketState().data;
  const phase = state?.phase;
  const [precision] = usePrecision();
  const bandWidth = state ? (Number(state.band.high) - Number(state.band.low)) / 1e6 : null;
  const [range, setRange] = useState<Range>("1D");
  // Points without a block time cannot be placed on a time axis; one point per second (the last) is kept.
  const points = useMemo(() => {
    const bySecond = new Map<number, MarkPoint>();
    for (const p of history.data?.points ?? []) if (p.blockTime !== null) bySecond.set(p.blockTime, p);
    return [...bySecond.values()];
  }, [history.data]);
  const markers = useMemo(() => chartMarkers(points, fixings.data ?? []), [points, fixings.data]);
  const claimsById = new Map((fixings.data ?? []).map((c) => [c.id, c]));

  const legend = markers.length > 0 && (
    <ul className={s.legend} aria-label="Events marked on the chart">
      {markers.map((m) => {
        if (m.kind === "opening")
          return (
            <li key={m.id}>
              <span className={s.legendDot} aria-hidden="true" />
              {m.text}
            </li>
          );
        const c = claimsById.get(m.id);
        return (
          <li key={m.id}>
            <span className={s.legendMark} aria-hidden="true" />
            <Link to={`/transfers/${encodeURIComponent(m.id)}`}>{m.text}</Link>
            {c && <span className={s.legendNote}>{claimLabel[c.status]}</span>}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className={s.root}>
      <div className={s.top}>
        <div className={s.heading}>
          <h2 className={s.title}>Mark price</h2>
          <InfoTip label="About the price history">
            Every point is a confirmed oracle update, shown in your time zone.
            {network?.kind === "test" && network.name === "localnet" && " On a local validator, history starts when the operator began indexing, and the validator keeps only recent transactions."}
          </InfoTip>
        </div>
        {legend}
        <Segmented<Range>
          size="sm"
          label="Time range"
          value={range}
          onChange={setRange}
          options={(["1H", "1D", "1W", "1M", "All"] as const).map((r) => ({ value: r, label: r }))}
        />
      </div>
      <div className={s.canvas}>
        {points.length > 0 ? (
          <Suspense fallback={<Skeleton width="100%" height={240} className={s.skeleton} />}>
            <MarkChart
              points={points}
              range={range}
              markers={markers}
              onMarkerClick={(id) => id !== "opening" && navigate(`/transfers/${encodeURIComponent(id)}`)}
              precision={precision}
              bandWidth={bandWidth}
            />
          </Suspense>
        ) : history.isError ? (
          <Failure title="Price history unavailable" fill>
            {describeFailure(history.error)}
          </Failure>
        ) : history.isPending ? (
          <Skeleton width="100%" height={240} className={s.skeleton} />
        ) : (
          <Empty title="No price history yet" fill>
            {phase === "PRE_OPENING"
              ? "The market opens with an auction. The chart starts at the opening price."
              : "Every point on this chart is a confirmed oracle update. None has been indexed yet."}
          </Empty>
        )}
      </div>
      {history.data && history.isError && <Delayed>Not updated: {describeFailure(history.error)}</Delayed>}
      {history.data && !history.isError && lag !== null && lag > LAG_SLOTS && <Delayed>Price history is {integer(lag)} slots behind the chain.</Delayed>}
    </div>
  );
}
