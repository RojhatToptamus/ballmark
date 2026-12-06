// From an official disclosure to the mark. One lane per place where a step runs, steps in order from left to right,
// and a last row for what the mark does meanwhile. Steps and roles: docs/ORACLE.md "Lifecycle of a transfer fee".
import { Diagram } from "../kit/svg.ts";

export const name = "fee-lifecycle";

const W = 1100;
const H = 528;
const d = new Diagram(
  W,
  H,
  "Lifecycle of a transfer fee",
  "Off-chain: 1 anyone proposes a fee with the official document. On Ethereum Sepolia: 2 the fee is asserted on UMA " +
    "with a bond, 3 the challenge period, 4 settlement, 5 publication to Wormhole. The Wormhole Guardians sign the " +
    "message. On Solana devnet: 6 delivery to FixingFeed, 7 the mark walks to the fee, 8 end. During steps 1 to 5 " +
    "trades move the mark as usual. During steps 6 to 8 the mark walks to the fee.",
);

const STOP = 20;
const X = Array.from({ length: 8 }, (_, i) => 206 + i * 118);
const R = STOP / 2;

interface Lane { title: string; y: number; h: number }
function lane(l: Lane) {
  d.region(24, l.y, W - 48, l.h);
  d.text(44, l.y + 45, l.title, { style: "region" });
  return l.y + 40; // the line of the stops
}

function stop(i: number, y: number, title: string, who: string) {
  d.badge(X[i], y, i + 1, "region", STOP);
  d.text(X[i], y + 30, title, { style: "title", anchor: "middle" });
  d.text(X[i], y + 48, who, { style: "meta", anchor: "middle" });
}

const yOff = lane({ title: "Off-chain", y: 24, h: 104 });
const yEth = lane({ title: "Ethereum Sepolia", y: 144, h: 144 });
const ySol = lane({ title: "Solana devnet", y: 304, h: 104 });

// ---- the path
d.edge([[X[0] + R, yOff], [X[1], yOff], [X[1], yEth - R]], { kind: "path" });
for (const i of [1, 2, 3]) d.edge([[X[i] + R, yEth], [X[i + 1] - R, yEth]], { kind: "path" });
d.edge([[X[4] + R, yEth], [X[5], yEth], [X[5], ySol - R]], { kind: "pathRelay" });
d.label(X[5] + 14, yEth + 60, "signed by the");
d.label(X[5] + 14, yEth + 76, "Wormhole Guardians");
for (const i of [5, 6]) d.edge([[X[i] + R, ySol], [X[i + 1] - R, ySol]], { kind: "path" });

stop(0, yOff, "Proposal", "Anyone, optional");
stop(1, yEth, "Assertion", "Operator or anyone");
stop(2, yEth, "Challenge period", "Anyone");
stop(3, yEth, "Settlement", "Anyone");
stop(4, yEth, "Publication", "Anyone");
stop(5, ySol, "Delivery", "Anyone");
stop(6, ySol, "Walk", "Operator or anyone");
stop(7, ySol, "End", "Operator");
d.note(X[2] - 54, yEth + 64, ["If disputed, UMA's vote decides.", "A false fee stops here."]);

// ---- what the mark does meanwhile
const yM = 424;
d.region(24, yM, W - 48, 80);
d.text(44, yM + 45, "The mark", { style: "region" });
d.rect(X[0] - 44, yM + 20, X[4] - X[0] + 88, 40, "card", 8); // steps 1 to 5
d.text((X[0] + X[4]) / 2, yM + 45, "Trades move the mark, as usual", { style: "label", anchor: "middle" });
d.rect(X[5] - 44, yM + 20, X[7] - X[5] + 64, 40, "focus", 8);
d.text((X[5] + X[7]) / 2 + 10, yM + 45, "The mark walks to the fee", { style: "strong", anchor: "middle", role: "accent" });

export const diagram = d;
