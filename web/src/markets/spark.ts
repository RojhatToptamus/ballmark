// The series of a market's 24-hour sparkline, from `MarketSummary.mark24h` (DESIGN.md 11.3): the guardian's indexed
// oracle updates, at most 48 points (the last mark of each 30-minute bucket), oldest first. The window is the last
// 24 hours, or the time since the opening when the market is younger. The line starts at the window's start and holds
// the last value until now. When the index does not cover the window there is no line, only the reason.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { absolute, duration } from "../lib/format";

const DAY = 86_400;

export type SparkSeries =
  | { ok: true; from: number; to: number; points: { t: number; v: number }[]; direction: "up" | "down" | "flat"; label: string }
  | { ok: false; reason: string };

type SparkInput = Pick<MarketSummary, "mark24h" | "opening" | "indexedSince">;

export function sparkSeries(m: SparkInput, nowSec: number): SparkSeries {
  if (m.mark24h === null) {
    const since = m.indexedSince;
    return { ok: false, reason: since !== null && since > nowSec - DAY ? `Indexed history covers ${duration(Math.max(0, nowSec - since), "floor")}, less than 24 hours.` : "Indexed history does not cover the last 24 hours." };
  }
  if (m.mark24h.length === 0) return { ok: false, reason: m.opening ? "No indexed oracle update in the last 24 hours." : "The market has not opened yet." };
  const young = m.opening !== null && m.opening.blockTime > nowSec - DAY;
  const from = young ? m.opening!.blockTime : nowSec - DAY;
  // The starting point may lie before the window (the mark in effect at its start): it is drawn at the start.
  const pts = m.mark24h.map((x) => ({ t: Math.max(x.t, from), v: Number(x.p) / 1e6 }));
  // A flat mark is still a line: the last value is held until now.
  const last = pts[pts.length - 1];
  if (last.t < nowSec) pts.push({ t: nowSec, v: last.v });
  if (pts[0].t > from) pts.unshift({ t: from, v: pts[0].v });
  const first = pts[0].v;
  const direction = last.v > first ? "up" : last.v < first ? "down" : "flat";
  const label = young ? `Since the opening at ${absolute(m.opening!.blockTime * 1000, nowSec * 1000)}` : "Last 24 hours";
  return { ok: true, from, to: nowSec, points: pts, direction, label };
}
