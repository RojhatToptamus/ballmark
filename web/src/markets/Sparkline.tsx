// A 24-hour sparkline drawn from indexed oracle updates (spark.ts), on the main chart's rules: a step line (the mark
// holds its value until the next update), the direction color over the window, a 2 px line and a soft fill that fades
// out. Without coverage it shows a dash and the reason.
import { useId } from "react";
import { DASH } from "../lib/format";
import { InfoTip } from "../ui/Tip";
import type { SparkSeries } from "./spark";
import s from "./Sparkline.module.css";

const W = 100, H = 32;

export function Sparkline({ series, size = "sm" }: { series: SparkSeries | null; size?: "sm" | "lg" }) {
  const fillId = useId();
  if (series === null) return <span className={`${s.box} ${s[size]} ${s.loading}`} aria-hidden="true" />;
  if (!series.ok)
    return (
      <span className={`${s.box} ${s[size]} ${s.none}`}>
        {DASH} <InfoTip label="Why there is no chart">{series.reason}</InfoTip>
      </span>
    );
  const vs = series.points.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  // A flat or nearly flat mark sits in the middle instead of being stretched into noise.
  const min = Math.max(hi * 0.002, 1e-9);
  if (hi - lo < min) {
    const mid = (hi + lo) / 2;
    lo = mid - min / 2;
    hi = mid + min / 2;
  }
  const x = (t: number) => ((t - series.from) / Math.max(1, series.to - series.from)) * W;
  const y = (v: number) => H - 2 - ((v - lo) / (hi - lo)) * (H - 4);
  let d = "";
  series.points.forEach((p, i) => {
    d += i === 0 ? `M${x(p.t).toFixed(2)},${y(p.v).toFixed(2)}` : `H${x(p.t).toFixed(2)}V${y(p.v).toFixed(2)}`;
  });
  const first = series.points[0].v, last = series.points[series.points.length - 1].v;
  const area = `${d}V${H}H${x(series.points[0].t).toFixed(2)}Z`;
  return (
    <svg className={`${s.box} ${s[size]}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${series.label}: from ${first.toFixed(4)} to ${last.toFixed(4)} €m`} data-direction={series.direction}>
      <title>{`${series.label}, from indexed oracle updates`}</title>
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className={s.fillTop} />
          <stop offset="1" className={s.fillBottom} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${fillId})`} />
      <path d={d} className={s.line} />
    </svg>
  );
}
