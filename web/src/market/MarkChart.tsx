// The mark price chart (TradingView Lightweight Charts), loaded on demand: it exists only when there is history.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import {
  AreaSeries, ColorType, createChart, CrosshairMode, type IChartApi, type ISeriesApi, LineStyle, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";
import { useTheme } from "../app/theme";
import { tokenColor } from "../lib/cssColor";
import s from "./ChartPanel.module.css";

export type Range = "1H" | "1D" | "1W" | "1M" | "All";
const SECONDS: Record<Exclude<Range, "All">, number> = { "1H": 3_600, "1D": 86_400, "1W": 604_800, "1M": 2_592_000 };

export default function MarkChart({ points, range }: { points: MarkPoint[]; range: Range }) {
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
