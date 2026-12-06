// The mark during a fixing from 5.00 to 10.00: one step per oracle update, Charlie's liquidation level, the liquidation,
// and Alice's long shrinking by auto-deleveraging at that moment. Data: scenario.ts.
import { fixed } from "../../lib/format";
import { ALICE, CHARLIE, FIXING, WALK } from "../scenario";
import { useWidth } from "../useWidth";
import s from "./diagrams.module.css";

const num = (v: bigint) => Number(v) / 1e6;

export function WalkChart() {
  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width < 480;
  const W = Math.max(width, 280);
  const pad = { l: 44, r: narrow ? 12 : 16, t: 16, b: 28 };
  const markH = narrow ? 200 : 240, gap = 52, posH = 56;
  const H = pad.t + markH + gap + posH + pad.b;
  const n = WALK.length - 1;
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r);
  const yMin = 4.5, yMax = 10.5;
  const y = (m: number) => pad.t + (1 - (m - yMin) / (yMax - yMin)) * markH;
  const posTop = pad.t + markH + gap;
  const py = (q: number) => posTop + posH - (q / 300) * posH;

  // step path: horizontal to the next update, then vertical
  let d = `M ${x(0)} ${y(num(WALK[0]))}`;
  for (let i = 1; i <= n; i++) d += ` H ${x(i)} V ${y(num(WALK[i]))}`;
  const ev = FIXING.step, evX = x(ev), evY = y(num(FIXING.at)), lvl = y(num(CHARLIE.liquidation!));
  const aliceBefore = num(ALICE.qty), aliceAfter = num(FIXING.aliceAfter);
  const ticks = [5, 6, 7, 8, 9, 10];

  return (
    <div ref={ref} className={s.chart}>
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`The mark rises from 5.00 to 10.00 in ${n} steps. At update ${ev} it passes Charlie's liquidation level ${fixed(CHARLIE.liquidation!, 2)}: Charlie is liquidated at ${fixed(FIXING.at, 2)} and Alice's long falls from 300 to 200 units.`}>
          {ticks.map((t) => (
            <g key={t}>
              <line className={s.grid} x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
              <text className={s.tick} x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end">{t.toFixed(2)}</text>
            </g>
          ))}
          <line className={s.threshold} x1={pad.l} x2={W - pad.r} y1={lvl} y2={lvl} />
          <text className={s.thresholdLabel} x={pad.l + 4} y={lvl + 16}>Charlie's liquidation level {fixed(CHARLIE.liquidation!, 2)}</text>
          <path className={s.markLine} d={d} />
          <circle className={s.event} cx={evX} cy={evY} r={5} />
          <text className={s.eventLabel} x={evX - 8} y={evY - 10} textAnchor="end">{narrow ? "" : `Update ${ev}: `}Charlie liquidated at {fixed(FIXING.at, 2)}</text>
          <text className={s.endLabel} x={x(n)} y={y(10) - 10} textAnchor="end">Fee 10.00</text>
          <text className={s.tick} x={x(0)} y={pad.t + markH + 16} textAnchor="start">Update 0</text>
          <text className={s.tick} x={x(n)} y={pad.t + markH + 16} textAnchor="end">Update {n}</text>

          {/* Alice's long below the chart */}
          <text className={s.rowLabel} x={pad.l} y={posTop - 10}>Alice's long, units</text>
          <rect className={s.longBar} x={x(0)} y={py(aliceBefore)} width={evX - x(0)} height={posTop + posH - py(aliceBefore)} rx={3} />
          <rect className={s.longBar} x={evX} y={py(aliceAfter)} width={x(n) - evX} height={posTop + posH - py(aliceAfter)} rx={3} />
          <rect className={s.removed} x={evX} y={py(aliceBefore)} width={x(n) - evX} height={py(aliceAfter) - py(aliceBefore)} rx={3} />
          <text className={s.barText} x={x(0) + 8} y={py(aliceBefore) + 18}>300</text>
          <text className={s.barText} x={evX + 8} y={py(aliceAfter) + 18}>200</text>
          <text className={s.removedText} x={x(n)} y={py(aliceBefore) - 6} textAnchor="end">−100 by ADL</text>
        </svg>
      )}
    </div>
  );
}
