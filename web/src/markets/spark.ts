// The series of a market's 24-hour sparkline, from indexed oracle updates only (DESIGN.md 11.3). The window is the
// last 24 hours, or the time since the opening when the market is younger. The line starts at the mark in effect at
// the window's start (the last update before it) and ends at the latest update. When the loaded history does not
// reach back to the window's start, there is no line, only the reason.
import type { MarkPoint } from "@ballmark/sdk/api-types";
import { absolute, duration } from "../lib/format";

const DAY = 86_400;

export type SparkSeries =
  | { ok: true; from: number; to: number; points: { t: number; v: number }[]; direction: "up" | "down" | "flat"; label: string }
  | { ok: false; reason: string };

export function sparkSeries(history: MarkPoint[], opening: { blockTime: number } | null, nowSec: number): SparkSeries {
  const timed = history.filter((p): p is MarkPoint & { blockTime: number } => p.blockTime !== null);
  if (timed.length === 0) return { ok: false, reason: "No indexed oracle update yet." };
  const young = opening !== null && opening.blockTime > nowSec - DAY;
  const from = young ? opening.blockTime : nowSec - DAY;
  const before = timed.filter((p) => p.blockTime <= from).at(-1);
  // Covered when an update at or before the window's start is loaded, or when the window starts at the opening and the
  // opening update itself is loaded.
  if (!before && !(young && timed.some((p) => p.kind === "opening"))) {
    const first = timed[0].blockTime;
    return { ok: false, reason: `Indexed history covers ${duration(Math.max(0, nowSec - first), "floor")}, less than 24 hours.` };
  }
  const inside = timed.filter((p) => p.blockTime > from);
  const pts = [...(before ? [{ t: from, v: Number(before.price) / 1e6 }] : []), ...inside.map((p) => ({ t: p.blockTime, v: Number(p.price) / 1e6 }))];
  if (pts.length === 0) return { ok: false, reason: "No indexed oracle update in the window." };
  // A flat mark is still a line: the last value is held until now.
  const last = pts[pts.length - 1];
  if (last.t < nowSec) pts.push({ t: nowSec, v: last.v });
  const first = pts[0].v;
  const direction = last.v > first ? "up" : last.v < first ? "down" : "flat";
  const label = young ? `Since the opening at ${absolute(opening.blockTime * 1000, nowSec * 1000)}` : "Last 24 hours";
  return { ok: true, from, to: nowSec, points: pts, direction, label };
}
