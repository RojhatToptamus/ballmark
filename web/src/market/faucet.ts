// The test faucet (a test facility of the operator's service): test USDC, and SOL for fees where the deployment
// allows it. The result shows as a notice; balances are re-read from chain afterwards.
import type { FaucetResult, FaucetSolSkipped } from "@ballmark/sdk/api-types";
import type { PublicKey } from "@solana/web3.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiFailure } from "../lib/api";
import { describeFailure } from "../lib/failure";
import { duration, sol, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useNotify } from "../tx/TxProvider";

export const grantText = (usdcE6: bigint, lamports: bigint) => `${usdc(usdcE6)} test USDC${lamports > 0n ? ` and ${sol(lamports)} SOL` : ""}`;

/** Why a grant came without SOL. Null when the faucet gives no SOL on this deployment. */
const SOL_SKIPPED: Record<FaucetSolSkipped, string | null> = {
  disabled: null,
  already_received: "No SOL this time: this wallet already received SOL from the faucet.",
  wallet_has_sol: "No SOL this time: this wallet already holds SOL for fees.",
  hourly_cap: "No SOL this time: the faucet reached its hourly limit for SOL. Try again later.",
  admin_reserve: "No SOL this time: the faucet's SOL reserve is low.",
};

export function faucetFailure(e: unknown): string {
  if (e instanceof ApiFailure && e.status === 429 && e.retryAfterSeconds !== undefined) return `The test faucet is at its limit for this wallet. Try again in ${duration(e.retryAfterSeconds)}.`;
  if (e instanceof ApiFailure && e.status === 403) return "The test faucet is off on this deployment.";
  return describeFailure(e);
}

export function useFaucet(owner: PublicKey | null) {
  const { network, config } = useNetwork();
  const notify = useNotify();
  const queryClient = useQueryClient();
  return useMutation<FaucetResult, unknown>({
    mutationFn: () => api.faucet(owner!.toBase58()),
    onSuccess: (r) =>
      notify({
        title: `Received ${grantText(BigInt(r.usdc), BigInt(r.solLamports))}`,
        tone: "positive",
        body: r.solSkipped ? SOL_SKIPPED[r.solSkipped] ?? undefined : undefined,
        links: r.signatures.flatMap((sig, i) => {
          const href = explorerUrl("tx", sig, network, config.data?.rpcUrl);
          return href ? [{ href, label: r.signatures.length > 1 ? `Transaction ${i + 1}` : "View transaction" }] : [];
        }),
      }),
    onError: (e) => notify({ title: "No test funds received", tone: "negative", body: faucetFailure(e) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["snapshot"] }),
  });
}
