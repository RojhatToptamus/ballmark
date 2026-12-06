// The operator's disclosed accounts (GET /config operatorAccounts): a test market maker and activity bots. Their fills
// are labeled wherever a fill appears, and their fills with each other are counted as simulated activity, never as
// users' activity. Older guardians publish no list: then nothing is labeled.
import type { OperatorAccount, PublicConfig } from "@ballmark/sdk/api-types";

export type OperatorIndex = ReadonlyMap<string, OperatorAccount>;

export function operatorIndex(config: Pick<PublicConfig, "operatorAccounts"> | undefined): OperatorIndex {
  return new Map((config?.operatorAccounts ?? []).map((a) => [a.wallet, a]));
}

/** The operator account behind a wallet, or null for a user. */
export const operatorOf = (index: OperatorIndex, wallet: string | null | undefined): OperatorAccount | null => (wallet ? (index.get(wallet) ?? null) : null);

/** Whether a fill is simulated activity: both sides are operator accounts. */
export const isSimulated = (index: OperatorIndex, taker: string, maker: string) => index.has(taker) && index.has(maker);

/** The short word shown on a fill. */
export const chipText = (a: OperatorAccount) => (a.role === "market-maker" ? "Test maker" : "Test bot");

/** Users' part of a 24-hour figure: the total minus the simulated part. null when either is unknown. */
export function usersPart(total: string | null, simulated: string | null | undefined): bigint | null {
  if (total === null || simulated === null || simulated === undefined) return null;
  const d = BigInt(total) - BigInt(simulated);
  return d > 0n ? d : 0n;
}
