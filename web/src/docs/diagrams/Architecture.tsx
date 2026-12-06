// What runs where. A drawing on wide columns; on narrow ones the same content as three stacked lists, because a
// scaled-down drawing would make its text unreadable.
import { useWidth } from "../useWidth";
import s from "./diagrams.module.css";

interface Box { id: string; x: number; y: number; w: number; title: string; sub?: string }
const H_BOX = 52;

const BOXES: Box[] = [
  { id: "app", x: 16, y: 34, w: 200, title: "Web app and your wallet", sub: "You sign every trade" },
  { id: "guardian", x: 260, y: 34, w: 220, title: "Guardian (operator)", sub: "Cranks, keeper, relay, API" },
  { id: "mm", x: 520, y: 34, w: 184, title: "Market maker", sub: "Ordinary orders" },
  { id: "lm", x: 16, y: 184, w: 150, title: "LimitMatcher", sub: "Order books" },
  { id: "core", x: 196, y: 184, w: 164, title: "Percolator core", sub: "Collateral, margin, PnL" },
  { id: "ewma", x: 390, y: 184, w: 144, title: "EwmaOracle", sub: "Moves the mark" },
  { id: "feed", x: 564, y: 184, w: 140, title: "FixingFeed", sub: "Confirmed fees" },
  { id: "whsol", x: 564, y: 264, w: 140, title: "Wormhole core", sub: "Checks signatures" },
  { id: "uma", x: 16, y: 384, w: 170, title: "UMA Optimistic Oracle", sub: "Challenge, vote" },
  { id: "tfo", x: 216, y: 384, w: 160, title: "TransferFeeOracle", sub: "Ballmark's contract" },
  { id: "whevm", x: 406, y: 384, w: 128, title: "Wormhole core" },
  { id: "guardians", x: 564, y: 384, w: 140, title: "Guardians", sub: "Wormhole, sign" },
];
const box = (id: string) => BOXES.find((b) => b.id === id)!;
const cx = (b: Box) => b.x + b.w / 2;

/** Arrow from one box edge to another: [from, to, label, label x offset]. */
type Edge = { d: string; label?: string; lx?: number; ly?: number; dashed?: boolean; anchor?: "end" };
const S = 184, W2 = 264, E = 384, TOP = 34 + H_BOX;
const EDGES: Edge[] = [
  { d: `M ${cx(box("app")) - 40} ${TOP} V ${S}`, label: "orders", lx: 26, ly: 132 },
  { d: `M ${cx(box("app")) + 40} ${TOP} L ${cx(box("core")) - 30} ${S}`, label: "trades", lx: 186, ly: 132 },
  { d: `M ${cx(box("guardian")) - 30} ${TOP} L ${cx(box("core")) + 30} ${S}`, label: "keeper, cap", lx: 306, ly: 132 },
  { d: `M ${cx(box("guardian")) + 40} ${TOP} L ${cx(box("ewma"))} ${S}`, label: "crank", lx: 448, ly: 132 },
  { d: `M 166 ${S + H_BOX / 2} H 196` },
  { d: `M 390 ${S + H_BOX / 2} H 360`, label: "mark", lx: 362, ly: S - 6 },
  { d: `M 564 ${S + H_BOX / 2} H 534`, label: "fee", lx: 538, ly: S - 6 },
  { d: `M ${cx(box("whsol"))} ${W2} V ${S + H_BOX}` },
  { d: `M ${cx(box("guardians"))} ${E} V ${W2 + H_BOX}`, label: "signed message", lx: 548, ly: 352, anchor: "end" },
  { d: `M 186 ${E + H_BOX / 2} H 216` },
  { d: `M 376 ${E + H_BOX / 2} H 406`, label: "publish", lx: 378, ly: E - 6 },
  { d: `M 534 ${E + H_BOX / 2} H 564` },
];

const ZONES = [
  { y: 4, h: 96, title: "Off chain" },
  { y: 152, h: 180, title: "Solana devnet" },
  { y: 356, h: 96, title: "Ethereum Sepolia" },
];

function Drawing() {
  return (
    <svg viewBox="0 0 720 456" className={s.arch} role="img" aria-label="Architecture. Off chain: the web app with your wallet, the guardian and a market maker. On Solana devnet: the Percolator core with the LimitMatcher, EwmaOracle and FixingFeed, and the Wormhole core program. On Ethereum Sepolia: UMA's Optimistic Oracle, Ballmark's TransferFeeOracle contract and the Wormhole core contract. Wormhole's Guardians sign the message that carries a confirmed fee to Solana.">
      <defs>
        <marker id="arch-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 8 4 L 0 8 z" className={s.arrowHead} />
        </marker>
      </defs>
      {ZONES.map((z) => (
        <g key={z.title}>
          <rect className={s.zone} x={0} y={z.y} width={720} height={z.h} rx={12} />
          <text className={s.zoneTitle} x={12} y={z.y + 18}>{z.title}</text>
        </g>
      ))}
      {EDGES.map((e, i) => (
        <g key={i}>
          <path className={e.dashed ? s.edgeDashed : s.edge} d={e.d} markerEnd="url(#arch-arrow)" />
          {e.label && <text className={s.edgeLabel} x={e.lx} y={e.ly} textAnchor={e.anchor ?? "start"}>{e.label}</text>}
        </g>
      ))}
      {BOXES.map((b) => (
        <g key={b.id}>
          <rect className={s.box} x={b.x} y={b.y} width={b.w} height={H_BOX} rx={8} />
          <text className={s.boxTitle} x={b.x + 10} y={b.y + (b.sub ? 21 : 31)}>{b.title}</text>
          {b.sub && <text className={s.boxSub} x={b.x + 10} y={b.y + 38}>{b.sub}</text>}
        </g>
      ))}
    </svg>
  );
}

const LISTS = [
  { title: "Off chain", items: [["Web app and your wallet", "You sign every order, trade and withdrawal."], ["Guardian", "The operator's service: cranks, keeper, relay, opening auction, API."], ["Market maker", "Places ordinary orders, like any trader."]] },
  { title: "Solana devnet", items: [["Percolator core", "Collateral, trades, margin, PnL, liquidation."], ["LimitMatcher", "Each trader's order book."], ["EwmaOracle", "Moves the mark."], ["FixingFeed", "Holds confirmed transfer fees."], ["Wormhole core", "Checks the Guardians' signatures."]] },
  { title: "Ethereum Sepolia", items: [["UMA Optimistic Oracle", "Challenge period and vote."], ["TransferFeeOracle", "Ballmark's contract: asserts fees, publishes confirmed ones."], ["Wormhole", "The Guardians sign the message for Solana."]] },
];

export function Architecture() {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div ref={ref}>
      {width >= 600 ? (
        <Drawing />
      ) : (
        <div className={s.archList}>
          {LISTS.map((z) => (
            <div key={z.title} className={s.archZone}>
              <p className={s.zoneTitleHtml}>{z.title}</p>
              <dl className={s.archItems}>
                {z.items.map(([t, d]) => (
                  <div key={t}>
                    <dt>{t}</dt>
                    <dd>{d}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
