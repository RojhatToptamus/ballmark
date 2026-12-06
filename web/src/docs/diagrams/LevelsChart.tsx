// Liquidation levels of the three positions, on one axis of the mark. Data: scenario.ts (SDK liquidationMarks).
import { fixed } from "../../lib/format";
import { OPEN_MARK, TRADERS } from "../scenario";
import { useWidth } from "../useWidth";
import s from "./diagrams.module.css";

const num = (v: bigint) => Number(v) / 1e6;

export function LevelsChart() {
  const [ref, width] = useWidth<HTMLDivElement>();
  const narrow = width < 480;
  const W = Math.max(width, 280);
  const pad = { l: narrow ? 72 : 112, r: 12, t: 8, b: 28 };
  const rowH = 44, H = pad.t + rowH * TRADERS.length + pad.b;
  const lo = 4, hi = 16;
  const x = (m: number) => pad.l + ((m - lo) / (hi - lo)) * (W - pad.l - pad.r);
  const ticks = narrow ? [4, 8, 12, 16] : [4, 6, 8, 10, 12, 14, 16];
  const entry = num(OPEN_MARK);

  return (
    <div ref={ref} className={s.chart}>
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label="Liquidation levels: Alice's long has none. Bob's short is liquidatable above 12.49 and its collateral is used up at 14.99. Charlie's short is liquidatable above 8.37 and its collateral is used up at 10.04.">
          {ticks.map((t) => (
            <g key={t}>
              <line className={s.grid} x1={x(t)} x2={x(t)} y1={pad.t} y2={H - pad.b} />
              <text className={s.tick} x={x(t)} y={H - 8} textAnchor="middle">{t}</text>
            </g>
          ))}
          {TRADERS.map((t, i) => {
            const top = pad.t + i * rowH + 10, h = rowH - 20, liq = t.liquidation === null ? null : num(t.liquidation), bk = t.bankrupt === null ? null : num(t.bankrupt);
            return (
              <g key={t.name}>
                <text className={s.rowLabel} x={0} y={top + h / 2} dy="0.32em">{t.name} {narrow ? "" : `${t.side} ${fixed(t.qty, 0)}`}</text>
                {liq === null ? (
                  <>
                    <rect className={s.safe} x={x(lo)} y={top} width={x(hi) - x(lo)} height={h} rx={4} />
                    <text className={s.barText} x={x(entry) + 8} y={top + h / 2} dy="0.32em">No liquidation level at 1x</text>
                  </>
                ) : (
                  <>
                    <rect className={s.safe} x={x(lo)} y={top} width={x(liq) - x(lo)} height={h} rx={4} />
                    <rect className={s.liquidatable} x={x(liq)} y={top} width={x(Math.min(bk!, hi)) - x(liq)} height={h} />
                    {bk! < hi && <rect className={s.usedUp} x={x(bk!)} y={top} width={x(hi) - x(bk!)} height={h} rx={4} />}
                    <text className={s.levelText} x={x(liq) - 4} y={top + h / 2} dy="0.32em" textAnchor="end">{fixed(t.liquidation!, 2)}</text>
                    {x(hi) - x(bk!) > 44 && <text className={s.levelText} x={x(bk!) + 4} y={top + h / 2} dy="0.32em">{fixed(t.bankrupt!, 2)}</text>}
                  </>
                )}
                <line className={s.entry} x1={x(entry)} x2={x(entry)} y1={top - 4} y2={top + h + 4} />
              </g>
            );
          })}
        </svg>
      )}
      <ul className={s.legend}>
        <li><span className={`${s.swatch} ${s.safe}`} />Above maintenance margin</li>
        <li><span className={`${s.swatch} ${s.liquidatable}`} />Can be liquidated</li>
        <li><span className={`${s.swatch} ${s.usedUp}`} />Collateral used up</li>
        <li><span className={`${s.swatch} ${s.entryKey}`} />Entry at 5.00</li>
      </ul>
    </div>
  );
}
