// Mark price over time from indexed oracle updates (GET /history/mark). Every point is a confirmed
// UpdateOracle; nothing is interpolated or seeded. Without history the chart says why it is empty. The opening and
// each transfer fixing are marked on the oracle update that carried them, and linked to their claim.
import type { MarkPoint, TransferClaimView } from "@ballmark/sdk/api-types";
import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { describeFailure } from "../lib/failure";
import { eurMillions, integer, price } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useFixings, useHealth, useMarketState, useMarkHistory } from "../network/queries";
import { claimLabel } from "../pages/claims";
import { Segmented } from "../ui/Segmented";
import { Delayed, Empty, Failure, Skeleton } from "../ui/states";
import s from "./ChartPanel.module.css";
import type { ChartMarker, Range } from "./MarkChart";

const MarkChart = lazy(() => import("./MarkChart"));

/** History counts as delayed when the indexer is this many slots behind the chain (about a minute). */
const LAG_SLOTS = 150;

function chartMarkers(points: MarkPoint[], claims: TransferClaimView[]): ChartMarker[] {
  const out: ChartMarker[] = [];
  const opening = points.find((p) => p.kind === "opening");
  if (opening) out.push({ id: "opening", time: opening.blockTime!, kind: "opening", text: `Opening at ${price(BigInt(opening.price), 4)}` });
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
  const phase = useMarketState().data?.phase;
  const [range, setRange] = useState<Range>("1D");
  // Points without a block time cannot be placed on a time axis; one point per second (the last) is kept.
  const points = useMemo(() => {
    const bySecond = new Map<number, MarkPoint>();
    for (const p of history.data?.points ?? []) if (p.blockTime !== null) bySecond.set(p.blockTime, p);
    return [...bySecond.values()];
  }, [history.data]);
  const markers = useMemo(() => chartMarkers(points, fixings.data ?? []), [points, fixings.data]);
  const claimsById = new Map((fixings.data ?? []).map((c) => [c.id, c]));

  return (
    <div className={s.root}>
      <div className={s.top}>
        <h2 className={s.title}>Mark price</h2>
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
            <MarkChart points={points} range={range} markers={markers} onMarkerClick={(id) => id !== "opening" && navigate(`/transfers/${encodeURIComponent(id)}`)} />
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
      {history.data && lag !== null && lag > LAG_SLOTS && <Delayed>Price history is {integer(lag)} slots behind the chain.</Delayed>}
      {markers.length > 0 && (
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
      )}
      {network?.kind === "test" && network.name === "localnet" && points.length > 0 && (
        <p className={s.caption}>On a local validator, history starts when the operator began indexing. The validator keeps only recent transactions.</p>
      )}
    </div>
  );
}

