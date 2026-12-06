// What runs where, and the path of a transfer fee from Ethereum Sepolia to the mark on Solana.
// Facts: README "How it works", docs/ORACLE.md "Components" and "Lifecycle of a transfer fee", THIRD_PARTY.md.
import { Diagram } from "../kit/svg.ts";

export const name = "architecture";

const W = 1160;
const H = 664;
const d = new Diagram(
  W,
  H,
  "Ballmark architecture",
  "Off-chain: the guardian service, the web app, the trader's wallet and the test agents. On Ethereum Sepolia: " +
    "Ballmark's TransferFeeOracle contract asserts a transfer fee on UMA's Optimistic Oracle V3 and publishes the " +
    "settled fee to the Wormhole core contract. On Solana devnet: the Wormhole core program verifies the signed " +
    "message, FixingFeed holds the fee as the target price, EwmaOracle updates the mark in the Percolator core, and " +
    "the LimitMatcher sends fills to the Percolator core.",
);

// Grid: off-chain column, then three chain columns. Rows A and B on Sepolia, C and D on Solana.
const OFF = { x: 24, w: 176 };
const CHAIN_X = 352;
const CW = 168; // chain card width
const OW = 136; // off-chain card width
const C1 = 372, C2 = 660, C3 = 948;
const A = 72, B = 208, C = 384, D = 520;

d.region(OFF.x, 24, OFF.w, 576, "Off-chain");
d.region(CHAIN_X, 24, C2 + CW + 20 - CHAIN_X, 264, "Ethereum Sepolia");
d.region(CHAIN_X, 336, C3 + CW + 20 - CHAIN_X, 264, "Solana devnet");

const ox = OFF.x + 20;
const guardian = d.card(ox, A, OW, { title: "Guardian service", meta: "Ballmark", ballmark: true });
const web = d.card(ox, B, OW, { title: "Web app", meta: "Ballmark", ballmark: true });
const wallet = d.card(ox, C, OW, { title: "Trader's wallet", meta: "Any Solana wallet" });
const agents = d.card(ox, D, OW, { title: "Test agents", meta: "Ballmark", ballmark: true });

const tfo = d.card(C1, A, CW, { title: "TransferFeeOracle", meta: "Ballmark", ballmark: true });
const whe = d.card(C2, A, CW, { title: "Wormhole core", meta: "Wormhole" });
const uma = d.card(C1, B, CW, { title: "Optimistic Oracle V3", meta: "UMA" });

const whs = d.card(C2, C, CW, { title: "Wormhole core", meta: "Wormhole" });
const feed = d.card(C3, C, CW, { title: "FixingFeed", meta: "Ballmark", ballmark: true });
const lm = d.card(C1, D, CW, { title: "LimitMatcher", meta: "Percolator · patch 0001" });
const core = d.card(C2, D, CW, { title: "Percolator core", meta: "Percolator · patch 0001", focus: true });
const ewma = d.card(C3, D, CW, { title: "EwmaOracle", meta: "Percolator · patch 0002" });

// ---- the fee path, numbered in order. A step number sits on its connector.
const l1 = tfo.cx - 16, l2 = tfo.cx + 16;
d.edge([[l1, tfo.b], [l1, uma.y]], { kind: "path" });
d.edge([[l2, uma.y], [l2, tfo.b]], { kind: "path" });
d.badge(l1, 154, 1);
d.badge(l2, 182, 2);
d.label(l2 + 16, 158, "assert fee, bond");
d.label(l2 + 16, 186, "settled true");

d.edge([[tfo.r, 100], [whe.x, 100]], { kind: "path" });
d.badge((tfo.r + whe.x) / 2, 100, 3);
d.label((tfo.r + whe.x) / 2, 84, "publish fee", { anchor: "middle" });

d.edge([[whe.cx, whe.b], [whs.cx, whs.y]], { kind: "pathRelay" });
d.badge(whe.cx, 312, 4, "canvas");
d.label(whe.cx + 16, 316, "signed message");

d.edge([[whs.r, whs.cy], [feed.x, feed.cy]], { kind: "path" });
d.badge((whs.r + feed.x) / 2, whs.cy, 5);
d.label((whs.r + feed.x) / 2, whs.cy - 16, "verified message", { anchor: "middle" });

d.edge([[feed.cx, feed.b], [ewma.cx, ewma.y]], { kind: "path" });
d.badge(feed.cx, 480, 6);
d.label(feed.cx + 16, 484, "target price");

d.edge([[ewma.x, ewma.cy], [core.r, core.cy]], { kind: "path" });
d.badge((ewma.x + core.r) / 2, ewma.cy, 7);
d.label((ewma.x + core.r) / 2, ewma.cy - 16, "mark update", { anchor: "middle" });

// ---- trades
d.edge([[lm.r, lm.cy], [core.x, core.cy]]);
d.label((lm.r + core.x) / 2, lm.cy - 12, "fills", { anchor: "middle" });
d.edge([[wallet.r, wallet.cy], [300, wallet.cy], [300, 536], [lm.x, 536]]);
d.label(240, wallet.cy - 8, "signed trades", { anchor: "middle" });
d.edge([[agents.r, 560], [lm.x, 560]]);
d.label(240, 552, "orders", { anchor: "middle" });
d.edge([[web.cx, web.b], [wallet.cx, wallet.y]]);
d.label(web.cx + 12, 328, "sign request");

// ---- the guardian service: dashed, because anyone can send these steps in its place
d.edge([[web.cx, web.y], [guardian.cx, guardian.b]], { kind: "service" });
d.label(web.cx + 12, 172, "reads");
d.edge([[guardian.r, 92], [tfo.x, 92]], { kind: "service" });
d.label(276, 84, "assert · settle · publish", { anchor: "middle" });
d.edge([[guardian.r, 112], [232, 112], [232, 312], [460, 312], [460, 336]], { kind: "service" });
d.label(346, 304, "crank · keeper · relay", { anchor: "middle" });

d.legend(44, 640, [
  { kind: "path", text: "Fee path" },
  { kind: "flow", text: "Trade or program call" },
  { kind: "service", text: "Off-chain step, anyone can send it" },
  { kind: "ballmark", text: "Ballmark code" },
]);

export const diagram = d;
