// The component sheet: every primitive of the kit in one frame, for review and as a reference for new figures.
import { Diagram, textWidth } from "../kit/svg.ts";
import { CSS_VAR, TYPE, type Role } from "../kit/tokens.ts";

export const name = "components";

const W = 1440;
const H = 808;
const d = new Diagram(W, H, "Ballmark diagram components", "Cards, connectors, step numbers, regions, boundaries, role chips, notes, color roles and type.");

const caption = (x: number, y: number, s: string) => d.text(x, y, s, { style: "label" });
const COL = 448; // three columns of 448 with 24 between them
const cx = (i: number) => 24 + i * (COL + 24);

// ---- cards
d.region(24, 24, W - 48, 168, "Cards");
const cards: [string, Parameters<Diagram["card"]>[3]][] = [
  ["Third-party, as deployed", { title: "Wormhole core", meta: "Wormhole" }],
  ["Ballmark code", { title: "FixingFeed", meta: "Ballmark", ballmark: true }],
  ["Upstream with a Ballmark patch", { title: "EwmaOracle", meta: "Percolator · patch 0002" }],
  ["Focus: one per figure", { title: "Percolator core", meta: "Percolator · patch 0001", focus: true }],
  ["Left-aligned: a step or a capability", { title: "Relay a verified fee", h: 40, align: "start" }],
  ["Title only", { title: "Web app" }],
];
cards.forEach(([cap, o], i) => {
  const x = 44 + i * 228;
  d.card(x, 72, 208, o);
  caption(x, 152, cap);
});

// ---- connectors
let y0 = 216;
d.region(cx(0), y0, COL, 192, "Connectors");
const kinds: [Parameters<Diagram["edge"]>[1], string][] = [
  [{ kind: "flow" }, "Trade or program call"],
  [{ kind: "service" }, "Off-chain step, anyone can send it"],
  [{ kind: "path" }, "Fee path"],
  [{ kind: "pathRelay" }, "Fee path, carried off-chain"],
];
kinds.forEach(([o, s], i) => {
  const y = y0 + 68 + i * 28;
  d.edge([[cx(0) + 20, y], [cx(0) + 116, y]], o);
  caption(cx(0) + 136, y + 4, s);
});
d.edge([[cx(0) + 340, y0 + 64], [cx(0) + 372, y0 + 64], [cx(0) + 372, y0 + 144], [cx(0) + 420, y0 + 144]]);
caption(cx(0) + 340, y0 + 172, "Bends: 8 px arcs");

d.region(cx(1), y0, COL, 192, "Steps and labels");
d.edge([[cx(1) + 20, y0 + 100], [cx(1) + 220, y0 + 100]], { kind: "path" });
d.badge(cx(1) + 120, y0 + 100, 3);
d.label(cx(1) + 120, y0 + 84, "publish fee", { anchor: "middle" });
d.edge([[cx(1) + 280, y0 + 52], [cx(1) + 280, y0 + 148]], { kind: "path" });
d.badge(cx(1) + 280, y0 + 100, 4);
d.label(cx(1) + 296, y0 + 104, "signed message");
caption(cx(1) + 20, y0 + 172, "The number sits on its connector. Lowercase label.");

d.region(cx(2), y0, COL, 192, "Roles and notes");
let rx = cx(2) + 20;
for (const r of ["Trader", "Anyone", "Operator", "Operator or anyone"]) rx += d.chip(rx, y0 + 48, r) + 8;
d.note(cx(2) + 20, y0 + 88, ["Neutral note.", "One idea, two lines at most."]);
d.note(cx(2) + 248, y0 + 88, ["Accent note.", "A guarantee."], { role: "accent" });
d.note(cx(2) + 20, y0 + 136, ["Warning note.", "A known limitation."], { role: "warning" });

// ---- color roles
y0 = 432;
d.region(24, y0, W - 48, 152, "Color roles, from web/src/styles/tokens.css");
const roles: Role[] = ["canvas", "region", "card", "focus", "chip", "text", "text2", "text3", "flow", "service", "accent", "warning", "brand"];
roles.forEach((r, i) => {
  const x = 44 + i * 106;
  d.rect(x, y0 + 48, 40, 40, r, 8, "chip");
  d.text(x, y0 + 108, r, { style: "strong" });
  d.text(x, y0 + 124, CSS_VAR[r], { style: "label" });
});

// ---- regions and type
y0 = 608;
d.region(cx(0), y0, COL, 176, "Regions and boundaries");
d.card(cx(0) + 20, y0 + 56, 152, { title: "LimitMatcher", meta: "Percolator · patch 0001" });
d.boundary(cx(0) + 196, y0 + 56, 232, 96, "Operator: admin key", "region");
d.card(cx(0) + 216, y0 + 80, 112, { title: "Admin key", h: 40 });
caption(cx(0) + 340, y0 + 96, "Outline:");
caption(cx(0) + 340, y0 + 112, "trust only");

d.region(cx(1), y0, W - 48 - COL - 24, 176, "Type: Inter, two sizes, three weights");
const samples: [keyof typeof TYPE, string, string][] = [
  ["region", "Solana devnet", "Region 14 / 500"],
  ["title", "Percolator core", "Card title 14 / 500"],
  ["meta", "Percolator · patch 0001", "Meta 12 / 400"],
  ["label", "verified message", "Label 12 / 400"],
  ["strong", "Operator", "Chip, note 12 / 500"],
];
let tx = cx(1) + 20;
for (const [st, s, cap] of samples) {
  d.text(tx, y0 + 76, s, { style: st });
  caption(tx, y0 + 100, cap);
  tx += Math.max(textWidth(s, TYPE[st].size, TYPE[st].weight), textWidth(cap, 12)) + 40;
}
d.badge(cx(1) + 28, y0 + 136, 5);
caption(cx(1) + 44, y0 + 140, "Step number 11 / 600, tabular figures");

export const diagram = d;
