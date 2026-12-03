import type { ClaimStatus } from "@ballmark/sdk/api-types";
import { Tag, type TagTone } from "../ui/Tag";

export const claimLabel: Record<ClaimStatus, string> = {
  PROPOSED: "Proposed",
  UNDER_REVIEW: "Under review",
  APPROVED: "Approved",
  CARRYING: "Moving the mark",
  DONE: "Applied",
  REJECTED: "Rejected",
};

const tone: Record<ClaimStatus, TagTone> = {
  PROPOSED: "neutral",
  UNDER_REVIEW: "warning",
  APPROVED: "warning",
  CARRYING: "warning",
  DONE: "accent",
  REJECTED: "neutral",
};

/** A proposal's status as a tag: a word, colored only while it affects the market. */
export function ClaimStatusText({ status }: { status: ClaimStatus }) {
  return <Tag tone={tone[status]}>{claimLabel[status]}</Tag>;
}
