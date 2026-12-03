// The mark price chart (TradingView Lightweight Charts), loaded on demand: it exists only when there is history.
// Times are block times shown in the viewer's time zone. The price scale spans at least the trade band, so a flat
// mark does not look volatile. The library's attribution logo stays, as its license asks; the plot keeps room for it.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import {
  AreaSeries, ColorType, createChart, createSeriesMarkers, CrosshairMode, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi,
  LineStyle, LineType, type Time, TickMarkType, type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";
import { useTheme } from "../app/theme";
import { tokenColor } from "../lib/cssColor";
import s from "./ChartPanel.module.css";

export type Range = "1H" | "1D" | "1W" | "1M" | "All";

/** An event on the time axis, placed on the oracle update that carries it. Its text is in the legend: labels drawn
 *  on the canvas overlap when events are close and are cut off at the edges. */
export interface ChartMarker { id: string; time: number; kind: "opening" | "fixing"; text: string }
const SECONDS: Record<Exclude<Range, "All">, number> = { "1H": 3_600, "1D": 86_400, "1W": 604_800, "1M": 2_592_000 };

/** Below this visible span the time axis shows seconds. */
const SECONDS_BELOW = 600;
/** Room on the left of the first point, in pixels, for the first tick label and the attribution logo. */
const LEFT_ROOM = 64;

const seconds = (t: Time) => (typeof t === "number" ? t : 0);
const local = (t: Time, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o).format(new Date(seconds(t) * 1000));

interface Props {
  points: MarkPoint[];
  range: Range;
  markers: ChartMarker[];
  onMarkerClick: (id: string) => void;
  /** Decimals of the last-price label, as selected in the order book. */
  precision: number;
  /** Width of the current trade band in €m: the smallest price range the scale shows. */
  bandWidth: number | null;
}

export default function MarkChart({ points, range, markers, onMarkerClick, precision, bandWidth }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Area"> | null>(null);
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const click = useRef(onMarkerClick);
  const band = useRef(bandWidth);
  const short = useRef(false);
  const { theme } = useTheme();
  const readout = useRef<HTMLParagraphElement>(null);
  const latest = useRef<{ value: number; time: number } | null>(null);
  // Written straight to the element: the crosshair moves many times a second and must not re-render the page.
  const showReadout = (v: { value: number; time: number } | null) => {
    const r = v ?? latest.current, box = readout.current;
    if (!box) return;
    box.textContent = r ? `€${r.value.toFixed(2)}m · ${r.value.toFixed(precisionRef.current)} · ${local(r.time as Time, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "";
    box.dataset.hover = v ? "true" : "false";
  };
  const precisionRef = useRef(precision);
  precisionRef.current = precision;

  useEffect(() => {
    click.current = onMarkerClick;
    band.current = bandWidth;
  });

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 12, attributionLogo: true },
      grid: { vertLines: { visible: false } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.18 } },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (t: Time, type: TickMarkType) => {
          switch (type) {
            case TickMarkType.Year: return local(t, { year: "numeric" });
            case TickMarkType.Month: return local(t, { month: "short" });
            case TickMarkType.DayOfMonth: return local(t, { day: "numeric", month: "short" });
            default: return local(t, { hour: "2-digit", minute: "2-digit", ...(short.current ? { second: "2-digit" } : {}) });
          }
        },
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { style: LineStyle.Dashed, width: 1 },
        horzLine: { style: LineStyle.Dashed, width: 1 },
      },
      localization: {
        locale: "en-GB",
        timeFormatter: (t: Time) => local(t, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }),
        tickmarksPriceFormatter: (prices: number[]) => prices.map((p) => p.toFixed(2)),
      },
    });
    chart.current = c;
    // A step line: the mark holds its value until the next oracle update, so nothing is drawn between two updates that
    // did not happen.
    series.current = c.addSeries(AreaSeries, {
      lineWidth: 2,
      lineType: LineType.WithSteps,
      crosshairMarkerRadius: 4,
      crosshairMarkerBorderWidth: 2,
      priceLineStyle: LineStyle.Dashed,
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
    markerApi.current = createSeriesMarkers(series.current, []);
    c.subscribeClick((p) => {
      if (typeof p.hoveredObjectId === "string") click.current(p.hoveredObjectId);
    });
    // The readout in the top left: the hovered update's price and time, or the latest one.
    c.subscribeCrosshairMove((p) => {
      const point = p.time !== undefined && series.current ? (p.seriesData.get(series.current) as { value?: number } | undefined) : undefined;
      showReadout(point?.value !== undefined ? { value: point.value, time: seconds(p.time!) } : null);
    });
    c.timeScale().subscribeVisibleTimeRangeChange((r) => {
      const next = r !== null && seconds(r.to) - seconds(r.from) < SECONDS_BELOW;
      if (next === short.current) return;
      short.current = next;
      c.applyOptions({ timeScale: { secondsVisible: next } });
    });
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      markerApi.current = null;
    };
  }, []);

  useEffect(() => {
    series.current?.applyOptions({ priceFormat: { type: "price", precision, minMove: 10 ** -precision } });
  }, [precision]);

  useEffect(() => {
    markerApi.current?.setMarkers(
      markers.map((m) => ({
        id: m.id,
        time: m.time as UTCTimestamp,
        position: "aboveBar",
        shape: m.kind === "fixing" ? "square" : "circle",
        size: 0.6,
        color: tokenColor(m.kind === "fixing" ? "--warning" : "--chart-text"),
      })),
    );
  }, [markers, theme]);

  // Colors follow the theme and come from the chart tokens (tokens.test.ts checks their contrast): an accent line with
  // an area fill that fades to nothing, and an ink label for the last price and the crosshair.
  useEffect(() => {
    const line = tokenColor("--chart-line");
    chart.current?.applyOptions({
      layout: { textColor: tokenColor("--chart-text") },
      grid: { horzLines: { color: tokenColor("--chart-grid") } },
      crosshair: {
        vertLine: { color: tokenColor("--chart-crosshair"), labelBackgroundColor: tokenColor("--chart-label-bg") },
        horzLine: { color: tokenColor("--chart-crosshair"), labelBackgroundColor: tokenColor("--chart-label-bg") },
      },
    });
    series.current?.applyOptions({ lineColor: line, topColor: tokenColor("--chart-area-top"), bottomColor: tokenColor("--chart-area-bottom"), priceLineColor: line });
  }, [theme]);

  useEffect(() => {
    series.current?.setData(points.map((p) => ({ time: p.blockTime as UTCTimestamp, value: Number(p.price) / 1e6 })));
    const last = points.at(-1);
    latest.current = last ? { value: Number(last.price) / 1e6, time: last.blockTime! } : null;
    showReadout(null);
    // showReadout reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points]);

  useEffect(() => {
    const c = chart.current, box = el.current;
    if (!c || !box || points.length === 0) return;
    const ts = c.timeScale();
    // Set the range, then, when the first point is in view, put it LEFT_ROOM pixels from the left edge: its tick
    // label is not cut off, the logo covers no data, and a range longer than the history opens no empty stretch.
    // The chart sizes itself after layout, so this runs again on every resize.
    const apply = () => {
      if (range === "All") ts.fitContent();
      else {
        const to = points[points.length - 1].blockTime!;
        ts.setVisibleRange({ from: (to - SECONDS[range]) as UTCTimestamp, to: to as UTCTimestamp });
      }
      const r = ts.getVisibleLogicalRange();
      const plot = box.clientWidth - c.priceScale("right").width();
      if (r && plot > LEFT_ROOM * 2) {
        const pad = ((r.to - Math.max(r.from, 0)) * LEFT_ROOM) / (plot - LEFT_ROOM);
        if (r.from < pad) ts.setVisibleLogicalRange({ from: -pad, to: r.to });
      }
    };
    let frame = requestAnimationFrame(apply);
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    });
    resized.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, [range, points]);

  return (
    <div className={s.chartWrap}>
      <div ref={el} className={s.chart} role="img" aria-label={`Mark chart, ${points.length} oracle updates${markers.length ? `, ${markers.length} marked events` : ""}`} />
      <p ref={readout} className={s.readout} aria-hidden="true" />
    </div>
  );
}
