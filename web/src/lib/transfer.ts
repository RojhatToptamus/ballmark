// The way of a transfer fee from its proposal to the mark, as an ordinary user should read it. Derived only from the
// claim (GET /fixings/:id): its status, its UMA assertion and its history. See docs/ORACLE.md, "Lifecycle".
import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { duration, fullTime } from "./format";

/** The address of a claim's page: under its market, because every market has its own claims. */
export const claimPath = (market: string, id: string) => `/markets/${encodeURIComponent(market)}/transfers/${encodeURIComponent(id)}`;

export type TransferStage =
  | "proposed" // stored with its document; not on UMA
  | "challenge" // asserted on UMA; anybody can dispute until the challenge period ends
  | "settling" // the challenge period ended without a dispute; the settlement on UMA is next
  | "disputed" // disputed on UMA; UMA's vote decides
  | "delivering" // UMA confirmed the fee; Wormhole carries it to Solana
  | "walking" // the market's feed holds the fee; the on-chain oracle moves the mark
  | "done"
  | "rejected";

export function transferStage(c: Pick<TransferClaimView, "status" | "uma">, nowMs: number): TransferStage {
  switch (c.status) {
    case "PROPOSED":
      return "proposed";
    case "UNDER_REVIEW":
      if (c.uma?.disputed) return "disputed";
      return c.uma && nowMs >= c.uma.challengeEndsAt * 1000 ? "settling" : "challenge";
    case "APPROVED":
      return "delivering";
    case "CARRYING":
      return "walking";
    case "DONE":
      return "done";
    case "REJECTED":
      return "rejected";
  }
}

/** True while a fee is on its way and the market still trades as usual (it closes to new positions only for the walk). */
export const pendingStage = (s: TransferStage) => s === "challenge" || s === "settling" || s === "disputed" || s === "delivering";

/** A heading and one or two plain sentences for the claim's current stage. */
export function stageSummary(c: TransferClaimView, nowMs: number): { title: string; text: string } {
  const u = c.uma, endsAt = u ? u.challengeEndsAt * 1000 : null;
  switch (transferStage(c, nowMs)) {
    case "proposed":
      return { title: "Proposed", text: "Stored with its document. It is not on UMA and has no effect on the market." };
    case "challenge":
      return {
        title: "Challenge period on UMA",
        text: `The fee is asserted on UMA. Anyone can dispute it until ${endsAt ? `${fullTime(endsAt)} (${duration((endsAt - nowMs) / 1000)} from now)` : "the challenge period ends"}. The market trades as usual.`,
      };
    case "settling":
      return { title: "Challenge period over", text: "Nobody disputed the fee. It is settled on UMA next, then carried to Solana. The market trades as usual." };
    case "disputed":
      return {
        title: "Disputed on UMA",
        text: "Somebody disputed the fee. It waits for UMA's vote, which can take days. If the vote confirms it, it continues to Solana; if not, it is rejected. The market trades as usual.",
      };
    case "delivering":
      return {
        title: "Confirmed by UMA, on its way to Solana",
        text: `UMA settled the fee as true. ${u?.wormholeSequence ? `Wormhole message ${u.wormholeSequence} carries it to Solana, where the Wormhole program checks the signatures and the market's feed takes it.` : "It is being published to Wormhole, which carries it to Solana."} The market trades as usual until it arrives.`,
      };
    case "walking":
      return { title: "Transfer fixing in progress", text: "The market's feed holds the fee. The on-chain oracle moves the mark to it in steps, and every open position is re-priced as it moves. New positions are off." };
    case "done":
      return { title: "Applied", text: "The mark reached the fee. Positions were re-priced, not closed." };
    case "rejected":
      return { title: "Rejected", text: rejection(c) };
  }
}

function rejection(c: TransferClaimView): string {
  if (!c.uma) return "The operator dropped the proposal before submitting it to UMA. It had no effect.";
  if (c.uma.delivered) return "A newer verified fee reached the market first. This one was not applied.";
  return "UMA resolved the assertion as not true. The fee never reached the market.";
}

export type StepState = "done" | "current" | "next" | "failed" | "skipped";
export interface LifecycleStep { key: string; label: string; state: StepState; atMs: number | null; note: string | null }

const historyAt = (c: TransferClaimView, status: TransferClaimView["status"]) => {
  const h = c.history.find((x) => x.status === status);
  return h ? Date.parse(h.at) : null;
};

/** The steps of the claim, in order, each with its state and the time it happened (or will end, for the challenge period). */
export function lifecycle(c: TransferClaimView, nowMs: number): LifecycleStep[] {
  const stage = transferStage(c, nowMs), u = c.uma;
  const order: TransferStage[] = ["proposed", "challenge", "settling", "delivering", "walking", "done"];
  // where a rejected claim stopped
  const stoppedAt: TransferStage | null =
    stage !== "rejected" ? null : !u ? "challenge" : u.delivered ? "walking" : "settling";
  const position = stage === "disputed" ? order.indexOf("settling") : stage === "rejected" ? order.indexOf(stoppedAt!) : order.indexOf(stage);
  const state = (i: number): StepState => {
    if (stage === "rejected") return i < position ? "done" : i === position ? "failed" : "skipped";
    if (stage === "done") return "done";
    if (stage === "proposed") return i === 0 ? "done" : "next"; // nothing runs until the operator submits it
    return i < position ? "done" : i === position ? "current" : "next";
  };
  const endsAt = u ? u.challengeEndsAt * 1000 : null;
  return [
    { key: "proposed", label: "Proposed with an official document", state: state(0), atMs: Date.parse(c.proposedAt), note: null },
    {
      key: "asserted", label: "Asserted on UMA, challenge period", state: state(1), atMs: u ? u.assertedAt * 1000 : null,
      note: u ? `Anyone can dispute until ${endsAt ? fullTime(endsAt) : "the end of the challenge period"}.` : stage === "rejected" ? "Dropped before it was submitted." : null,
    },
    {
      key: "confirmed", label: u?.disputed ? "Disputed, decided by UMA's vote" : "Confirmed by UMA", state: state(2), atMs: historyAt(c, "APPROVED"),
      note: u?.disputed && stage === "disputed" ? "Waiting for UMA's vote." : stage === "rejected" && u && !u.delivered ? "UMA resolved it as not true." : null,
    },
    {
      key: "delivered", label: "Carried to Solana by Wormhole", state: state(3), atMs: historyAt(c, "CARRYING"),
      note: u?.wormholeSequence ? `Wormhole message ${u.wormholeSequence}.` : null,
    },
    {
      key: "walk", label: "Mark moved to the fee", state: state(4), atMs: historyAt(c, "DONE") ?? historyAt(c, "CARRYING"),
      note: stage === "rejected" && u?.delivered ? "A newer verified fee was applied instead." : null,
    },
  ];
}
