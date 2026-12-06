// The label on a fill or an activity row of a disclosed operator account (lib/operator.ts): "Test maker" or "Test bot",
// with the account's purpose on hover and focus. Users' rows carry no chip.
import type { OperatorAccount } from "@ballmark/sdk/api-types";
import { chipText } from "../lib/operator";
import { Tag } from "../ui/Tag";
import { Term } from "../ui/Tip";

export function OperatorChip({ account }: { account: OperatorAccount | null }) {
  if (!account) return null;
  return (
    <Term definition={`${account.label}, run by the operator on this test market. ${account.purpose}`}>
      <Tag>{chipText(account)}</Tag>
    </Term>
  );
}
