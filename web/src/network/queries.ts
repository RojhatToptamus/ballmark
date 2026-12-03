// Live data. Guardian API reads poll at the network's interval; chain reads go straight to the RPC endpoint.
import type { Activity, BookSnapshot, Health, MarketState, MarkHistory, Page, Trade, TradingAccounts, TransferClaimView } from "@ballmark/sdk/api-types";
import { PublicKey } from "@solana/web3.js";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiFailure } from "../lib/api";
import { useNetwork } from "./NetworkProvider";

export function useMarketState() {
  const { pollMs } = useNetwork();
  return useQuery<MarketState, ApiFailure>({ queryKey: ["state"], queryFn: ({ signal }) => api.state(signal), refetchInterval: pollMs });
}

export function useBook() {
  const { pollMs } = useNetwork();
  return useQuery<BookSnapshot, ApiFailure>({ queryKey: ["book"], queryFn: ({ signal }) => api.book(signal), refetchInterval: pollMs });
}

export function useHealth() {
  const { pollMs } = useNetwork();
  return useQuery<Health, ApiFailure>({ queryKey: ["health"], queryFn: ({ signal }) => api.health(signal), refetchInterval: Math.max(pollMs, 5_000) });
}

export function useTradingAccounts(owner: PublicKey | null) {
  const key = owner?.toBase58() ?? null;
  return useQuery<TradingAccounts, ApiFailure>({
    queryKey: ["accounts", key],
    queryFn: ({ signal }) => api.accounts(key!, signal),
    enabled: key !== null,
    refetchInterval: 15_000,
  });
}

/** Confirmed oracle updates, oldest first. */
export function useMarkHistory() {
  const { pollMs } = useNetwork();
  return useQuery<MarkHistory, ApiFailure>({ queryKey: ["history", "mark"], queryFn: ({ signal }) => api.markHistory(5_000, signal), refetchInterval: pollMs * 2 });
}

export function useTrades() {
  const { pollMs } = useNetwork();
  return useQuery<Page<Trade>, ApiFailure>({ queryKey: ["history", "trades"], queryFn: ({ signal }) => api.trades(50, signal), refetchInterval: pollMs });
}

export function useActivity(owner: PublicKey | null) {
  const { pollMs } = useNetwork();
  const key = owner?.toBase58() ?? null;
  return useQuery<Page<Activity>, ApiFailure>({
    queryKey: ["activity", key],
    queryFn: ({ signal }) => api.activity(key!, 50, signal),
    enabled: key !== null,
    refetchInterval: pollMs * 2,
  });
}

/** Unix time of a slot as reported by the cluster. Null when the node no longer has that block. */
export function useBlockTime(slot: number | undefined) {
  const { connection } = useNetwork();
  return useQuery({
    queryKey: ["blockTime", connection?.rpcEndpoint, slot],
    queryFn: async () => {
      try {
        return await connection!.getBlockTime(slot!);
      } catch (e) {
        // A node keeps only recent blocks (a local validator about 4 minutes); older ones have no time here.
        if (e instanceof Error && /not available|skipped|cleaned up/i.test(e.message)) return null;
        throw e;
      }
    },
    enabled: connection !== null && slot !== undefined,
    staleTime: Infinity,
  });
}

export function useFixings() {
  return useQuery<TransferClaimView[], ApiFailure>({ queryKey: ["fixings"], queryFn: ({ signal }) => api.fixings(signal), refetchInterval: 10_000 });
}

export function useFixing(id: string) {
  return useQuery<TransferClaimView, ApiFailure>({ queryKey: ["fixings", id], queryFn: ({ signal }) => api.fixing(id, signal), refetchInterval: 10_000 });
}

/** Lamports held by a wallet. */
export function useSolBalance(owner: PublicKey | null) {
  const { connection, pollMs } = useNetwork();
  return useQuery({
    queryKey: ["sol", connection?.rpcEndpoint, owner?.toBase58()],
    queryFn: async () => BigInt(await connection!.getBalance(owner!)),
    enabled: connection !== null && owner !== null,
    refetchInterval: pollMs * 2,
  });
}

/**
 * Balance of an SPL token account in base units. An account that does not exist holds zero. The account must
 * hold `mint` and belong to `owner`; anything else is an error, not a balance.
 */
export function useTokenBalance(account: string | null, mint: string | null, owner: PublicKey | null) {
  const { connection, pollMs } = useNetwork();
  return useQuery({
    queryKey: ["token", connection?.rpcEndpoint, account, mint, owner?.toBase58()],
    queryFn: async () => {
      const info = await connection!.getAccountInfo(new PublicKey(account!));
      if (!info) return 0n;
      const data = info.data;
      if (data.length < 72) throw new Error("The test USDC account has an unexpected layout.");
      const accountMint = new PublicKey(data.subarray(0, 32)).toBase58();
      const accountOwner = new PublicKey(data.subarray(32, 64));
      if (accountMint !== mint || !accountOwner.equals(owner!)) throw new Error("The test USDC account reported by the API does not belong to this wallet.");
      return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
    },
    enabled: connection !== null && account !== null && mint !== null && owner !== null,
    refetchInterval: pollMs * 2,
  });
}
