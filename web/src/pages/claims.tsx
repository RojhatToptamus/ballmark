import type { ClaimStatus } from "@ballmark/sdk/api-types";
import s from "./claims.module.css";

export const claimLabel: Record<ClaimStatus, string> = {
  PROPOSED: "Proposed",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  CARRYING: "Moving the mark",
  DONE: "Applied",
  REJECTED: "Rejected",
};

const tone: Record<ClaimStatus, "neutral" | "caution" | "positive" | "muted"> = {
  PROPOSED: "neutral",
  UNDER_REVIEW: "caution",
  APPROVED: "caution",
  CARRYING: "caution",
  DONE: "positive",
  REJECTED: "muted",
};

/** A claim's status as text with a marker; badges are reserved for the market state and the cluster. */
export function ClaimStatusText({ status }: { status: ClaimStatus }) {
  return (
    <span className={s.status} data-tone={tone[status]}>
      {claimLabel[status]}
    </span>
  );
}
