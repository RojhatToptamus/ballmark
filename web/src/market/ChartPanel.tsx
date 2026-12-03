// Mark price over time from indexed oracle updates (GET /history/mark). Every point is a confirmed
// UpdateOracle; nothing is interpolated or seeded. Without history the chart says why it is empty.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import {
  AreaSeries, ColorType, createChart, CrosshairMode, type IChartApi, type ISeriesApi, LineStyle, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "../app/theme";
import { tokenColor } from "../lib/cssColor";
import { describeFailure } from "../lib/failure";
import { useMarketState, useMarkHistory } from "../network/queries";
import { Segmented } from "../ui/Segmented";
import { Empty, Failure, Skeleton } from "../ui/states";
import s from "./ChartPanel.module.css";

type Range = "1H" | "1D" | "1W" | "1M" | "All";
const SECONDS: Record<Exclude<Range, "All">, number> = { "1H": 3_600, "1D": 86_400, "1W": 604_800, "1M": 2_592_000 };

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
          <MarkChart points={points} range={range} />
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

function MarkChart({ points, range }: { points: MarkPoint[]; range: Range }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 12 },
      grid: { vertLines: { visible: false } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.15, bottom: 0.1 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { locale: "en-GB" },
    });
    chart.current = c;
    series.current = c.addSeries(AreaSeries, { lineWidth: 2, priceLineStyle: LineStyle.Dashed, priceFormat: { type: "price", precision: 4, minMove: 0.0001 } });
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, []);

  // Colors follow the theme. Light: ink line; dark: brand line. Area fill fades from 8% to 0%.
  useEffect(() => {
    const lineVar = theme === "dark" ? "--brand" : "--text";
    const line = tokenColor(lineVar);
    chart.current?.applyOptions({
      layout: { textColor: tokenColor("--text-2") },
      grid: { horzLines: { color: tokenColor("--line") } },
      crosshair: {
        vertLine: { color: tokenColor("--line-strong"), labelBackgroundColor: tokenColor("--text") },
        horzLine: { color: tokenColor("--line-strong"), labelBackgroundColor: tokenColor("--text") },
      },
    });
    series.current?.applyOptions({ lineColor: line, topColor: tokenColor(lineVar, 0.08), bottomColor: tokenColor(lineVar, 0), priceLineColor: line });
  }, [theme]);

  useEffect(() => {
    series.current?.setData(points.map((p) => ({ time: p.blockTime as UTCTimestamp, value: Number(p.price) / 1e6 })));
  }, [points]);

  useEffect(() => {
    const c = chart.current;
    if (!c || points.length === 0) return;
    if (range === "All") return c.timeScale().fitContent();
    const to = points[points.length - 1].blockTime!;
    c.timeScale().setVisibleRange({ from: (to - SECONDS[range]) as UTCTimestamp, to: to as UTCTimestamp });
  }, [range, points]);

  return <div ref={el} className={s.chart} role="img" aria-label={`Mark price chart, ${points.length} oracle updates`} />;
}
