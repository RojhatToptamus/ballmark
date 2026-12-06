// Who can change what. Roles: README "Trust assumptions", docs/ORACLE.md "What the guardian still does, and with
// which authority". The operator's column is a trust boundary, drawn as an outline, because the programs do not
// limit what the admin key does inside its rights.
import { Diagram } from "../kit/svg.ts";

export const name = "trust";

const W = 1160;
const H = 568;
const d = new Diagram(
  W,
  H,
  "Who can change what",
  "Traders sign their own orders, deposits and withdrawals. Anyone can crank the oracle, liquidate, relay a verified " +
    "fee, and assert or dispute a fee on UMA. The operator's admin key sets the open-interest cap and the opening " +
    "price, and runs the deficit reset; it can also replace the oracle authority. On Solana the programs check every " +
    "rule, and no key signs a mark update.",
);

const X0 = 24, GAP = 24;
const CWID = (W - 48 - 2 * GAP) / 3; // 354.67
const cx = (i: number) => X0 + i * (CWID + GAP);
const TOP = 24, RH = 256;

function column(i: number, rows: string[], o: { boundary?: string; title?: string }) {
  const x = cx(i);
  if (o.boundary) d.boundary(x, TOP + 8, CWID, RH - 8, o.boundary);
  else d.region(x, TOP, CWID, RH, o.title);
  rows.forEach((r, k) => d.card(x + 20, TOP + 48 + k * 48, CWID - 40, { title: r, h: 40, align: "start" }));
  return { x, cx: x + CWID / 2, b: TOP + RH };
}

const trader = column(0, ["Place and cancel orders", "Trade against resting orders", "Deposit and withdraw"], { title: "Trader" });
const anyone = column(1, ["Crank the oracle", "Liquidate, as the keeper", "Relay a verified fee", "Assert or dispute on UMA"], { title: "Anyone" });
const op = column(2, ["Set the open-interest cap", "Set the opening price", "Run the deficit reset"], { boundary: "Operator: admin key" });
d.note(op.x + 20, TOP + 48 + 3 * 48 + 4, ["The admin key can also replace", "the oracle authority."], { role: "warning" });

// Solana: the programs check every rule.
const SY = 368;
d.region(X0, SY, W - 48, 176, "Solana devnet");
const PW = 168;
const px = (k: number) => X0 + 20 + k * (PW + 24);
d.card(px(0), SY + 48, PW, { title: "LimitMatcher", meta: "Percolator · patch 0001" });
d.card(px(1), SY + 48, PW, { title: "Percolator core", meta: "Percolator · patch 0001", focus: true });
d.card(px(2), SY + 48, PW, { title: "EwmaOracle", meta: "Percolator · patch 0002" });
d.card(px(3), SY + 48, PW, { title: "FixingFeed", meta: "Ballmark", ballmark: true });
d.note(px(4) + 8, SY + 52, ["No key signs a mark update.", "EwmaOracle signs it with its", "own program address."], { role: "accent" });
d.text(X0 + 20, SY + 140, "The programs check every rule: margin, the trade band, liquidation, and the source of every fee.", {
  style: "label",
});

// One connector per role, into the Solana region.
d.edge([[trader.cx, trader.b], [trader.cx, SY]]);
d.label(trader.cx + 12, 324, "signed by the trader");
d.edge([[anyone.cx, anyone.b], [anyone.cx, SY]], { kind: "service" });
d.label(anyone.cx + 12, 324, "no key needed");
d.edge([[op.cx, op.b], [op.cx, SY]]);
d.label(op.cx + 12, 324, "signed by the admin key");

export const diagram = d;
