// Mark price over time from indexed oracle updates (GET /history/mark). Every point is a confirmed
// UpdateOracle; nothing is interpolated or seeded. Without history the chart says why it is empty.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import { lazy, Suspense, useMemo, useState } from "react";
import { describeFailure } from "../lib/failure";
import { useMarketState, useMarkHistory } from "../network/queries";
import { Segmented } from "../ui/Segmented";
import { Empty, Failure, Skeleton } from "../ui/states";
import s from "./ChartPanel.module.css";
import type { Range } from "./MarkChart";

const MarkChart = lazy(() => import("./MarkChart"));

export function ChartPanel() {
  const history = useMarkHistory();
  const phase = useMarketState().data?.phase;
  const [range, setRange] = useState<Range>("1D");
  // Points without a block time cannot be placed on a time axis; one point per second (the last) is kept.
  const points = useMemo(() => {
    const bySecond = new Map<number, MarkPoint>();
    for (const p of history.data?.points ?? []) if (p.blockTime !== null) bySecond.set(p.blockTime, p);
    return [...bySecond.values()];
  }, [history.data]);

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
            <MarkChart points={points} range={range} />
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
    </div>
  );
}

