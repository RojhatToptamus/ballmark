// The mark chart (TradingView Lightweight Charts), loaded on demand: it exists only when there is history. A step line,
// because the mark holds its value until the next oracle update; colored by direction over the visible window; a soft
// fill that fades out; almost no grid; quiet axis labels in the app's $ format. The visible range is fitted to the
// real data (no empty stretch). The crosshair is a thin vertical line with a dot on the line; the readout above the
// plot (ChartPanel) follows it. Markers for the opening and transfers are buttons with tooltips over the plot.
// Attribution for the library is in the app footer and the credits (its license), so the logo is off.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import {
  AreaSeries, ColorType, createChart, CrosshairMode, type IChartApi, type ISeriesApi, type LineWidth, LineStyle, LineType, type Time,
  TickMarkType, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "../app/theme";
import { tokenColor } from "../lib/cssColor";
import { usdMillions } from "../lib/format";
import { Tip } from "../ui/Tip";
import s from "./ChartPanel.module.css";

export type Range = "1H" | "1D" | "1W" | "1M" | "All";
export type Direction = "up" | "down" | "flat";

/** An event on the line: the opening or a transfer fixing, at the oracle update that carried it. */
export interface ChartMarker { id: string; time: number; price: number; kind: "opening" | "fixing"; text: string }
export interface Hover { value: number; time: number }

const seconds = (t: Time) => (typeof t === "number" ? t : 0);
const local = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o).format(new Date(t * 1000));
/** A chart price (millions, a float) in E6 units for the price formatter. */
const e6 = (p: number) => BigInt(Math.round(p * 1e6));
/** Main chart line: 2.5 px. Sparklines draw 2 px at their smaller size (DESIGN.md 9). */
const LINE_WIDTH = 2.5 as LineWidth;
const DIRECTION_TOKEN: Record<Direction, `--${string}`> = { up: "--positive", down: "--negative", flat: "--text-2" };

/** Decimals that tell neighboring ticks apart, at least two: "$23.95m", "$7.485m". */
function tickDecimals(prices: number[]): number {
  const step = prices.length > 1 ? Math.abs(prices[1] - prices[0]) : 1;
  return Math.min(4, Math.max(2, Math.ceil(-Math.log10(step || 1))));
}

interface Props {
  points: MarkPoint[];
  /** The visible window in unix seconds, already fitted to the data. */
  from: number;
  to: number;
  direction: Direction;
  markers: ChartMarker[];
  onMarkerClick: (id: string) => void;
  onHover: (h: Hover | null) => void;
  /** Width of the current trade band in $m: the smallest price range the scale shows. */
  bandWidth: number | null;
}

export default function MarkChart({ points, from, to, direction, markers, onMarkerClick, onHover, bandWidth }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const band = useRef(bandWidth);
  const hover = useRef(onHover);
  const [placed, setPlaced] = useState<{ m: ChartMarker; x: number; y: number }[]>([]);
  const { theme } = useTheme();

  useEffect(() => {
    band.current = bandWidth;
    hover.current = onHover;
  });

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 12, attributionLogo: false },
      grid: { vertLines: { visible: false } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        rightOffset: 0,
        lockVisibleTimeRangeOnResize: true,
        tickMarkFormatter: (t: Time, type: TickMarkType) => {
          switch (type) {
            case TickMarkType.Year: return local(seconds(t), { year: "numeric" });
            case TickMarkType.Month: return local(seconds(t), { month: "short" });
            case TickMarkType.DayOfMonth: return local(seconds(t), { day: "numeric", month: "short" });
            default: return local(seconds(t), { hour: "2-digit", minute: "2-digit" });
          }
        },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { width: 1, style: LineStyle.Solid, labelVisible: false },
        horzLine: { visible: false, labelVisible: false },
      },
      localization: {
        locale: "en-GB",
        priceFormatter: (p: number) => usdMillions(e6(p)),
        tickmarksPriceFormatter: (prices: number[]) => {
          const d = tickDecimals(prices);
          return prices.map((p) => usdMillions(e6(p), d));
        },
      },
    });
    chart.current = c;
    series.current = c.addSeries(AreaSeries, {
      lineWidth: LINE_WIDTH,
      lineType: LineType.WithSteps,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderWidth: 2,
      priceFormat: { type: "price", precision: 4, minMove: 0.0001 },
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const r = original();
        const width = band.current;
        if (!r?.priceRange || width === null) return r;
        const { minValue, maxValue } = r.priceRange;
        const half = Math.max((maxValue - minValue) / 2, width / 2), mid = (minValue + maxValue) / 2;
        return { ...r, priceRange: { minValue: mid - half, maxValue: mid + half } };
      },
    });
    c.subscribeCrosshairMove((p) => {
      const point = p.time !== undefined && series.current ? (p.seriesData.get(series.current) as { value?: number } | undefined) : undefined;
      hover.current(point?.value !== undefined ? { value: point.value, time: seconds(p.time!) } : null);
    });
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, []);

  // Colors follow the theme and the direction over the window; all come from tokens (tokens.test.ts checks them).
  useEffect(() => {
    const line = tokenColor(DIRECTION_TOKEN[direction]);
    const fill = Number(getComputedStyle(document.documentElement).getPropertyValue("--chart-fill-opacity")) || 0.16;
    chart.current?.applyOptions({
      layout: { textColor: tokenColor("--chart-text") },
      grid: { horzLines: { color: tokenColor("--chart-grid") } },
      crosshair: { vertLine: { color: tokenColor("--chart-crosshair") } },
    });
    series.current?.applyOptions({
      lineColor: line,
      topColor: tokenColor(DIRECTION_TOKEN[direction], fill),
      bottomColor: tokenColor(DIRECTION_TOKEN[direction], 0),
      crosshairMarkerBackgroundColor: line,
      crosshairMarkerBorderColor: tokenColor("--surface-panel"),
      pointMarkersVisible: points.length === 1,
      pointMarkersRadius: 4,
    });
  }, [theme, direction, points.length]);

  useEffect(() => {
    series.current?.setData(points.map((p) => ({ time: p.blockTime as UTCTimestamp, value: Number(p.price) / 1e6 })));
  }, [points]);

  // The window, applied after layout and again on every resize; the markers are placed after it.
  useEffect(() => {
    const c = chart.current, box = el.current;
    if (!c || !box || points.length === 0) return;
    const ts = c.timeScale();
    // A marker shows only when its time is inside the visible window. The library returns a coordinate for any time
    // in the data, also one before the window (the opening, on a range that starts later), which would put the marker
    // outside the chart. Marker times are data point times, so a point at the window's first bar still shows.
    const place = () => {
      const sr = series.current, visible = ts.getVisibleRange();
      if (!sr) return;
      setPlaced(
        markers.flatMap((m) => {
          if (!visible || m.time < (visible.from as number) || m.time > (visible.to as number)) return [];
          const x = ts.timeToCoordinate(m.time as UTCTimestamp), y = sr.priceToCoordinate(m.price);
          return x === null || y === null ? [] : [{ m, x, y }];
        }),
      );
    };
    const apply = () => {
      if (points.length > 1 && to > from) ts.setVisibleRange({ from: from as UTCTimestamp, to: to as UTCTimestamp });
      else ts.fitContent();
      requestAnimationFrame(place);
    };
    let frame = requestAnimationFrame(apply);
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    });
    resized.observe(box);
    ts.subscribeVisibleTimeRangeChange(place);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      ts.unsubscribeVisibleTimeRangeChange(place);
    };
  }, [from, to, points, markers, theme]);

  return (
    <div className={s.chartWrap}>
      <div ref={el} className={s.chart} role="img" aria-label={`Mark chart, ${points.length} oracle ${points.length === 1 ? "update" : "updates"}${markers.length ? `, ${markers.length} marked events` : ""}`} />
      {placed.map(({ m, x, y }) => (
        <Tip key={m.id} content={m.text}>
          <button
            type="button"
            className={s.marker}
            data-kind={m.kind}
            style={{ transform: `translate(${x}px, ${y}px)` }}
            aria-label={m.text}
            onClick={() => onMarkerClick(m.id)}
          />
        </Tip>
      ))}
    </div>
  );
}
