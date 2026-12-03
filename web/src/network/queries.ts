// Live data. Guardian API reads poll at the network's interval; chain reads go straight to the RPC endpoint.
import { findTradingAccounts, type TradingAccountKeys, usdcAccount } from "@ballmark/sdk/accounts";
import type { Activity, BookSnapshot, Health, MarketState, MarkHistory, Page, Trade, TransferClaimView } from "@ballmark/sdk/api-types";
import type { PublicKey } from "@solana/web3.js";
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

/** The wallet's portfolio and order book at the SDK's derived addresses, read from chain in one RPC call. */
export function useTradingAccounts(owner: PublicKey | null) {
  const { connection, chain, pollMs } = useNetwork();
  return useQuery<TradingAccountKeys>({
    queryKey: ["tradingAccounts", connection?.rpcEndpoint, chain?.dex.toBase58(), owner?.toBase58()],
    queryFn: () => findTradingAccounts(connection!, chain!, owner!),
    enabled: connection !== null && chain !== null && owner !== null,
    refetchInterval: pollMs * 5,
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

/** Test USDC in the wallet's associated token account, in base units. An account that does not exist holds zero. */
export function useWalletUsdc(owner: PublicKey | null) {
  const { connection, chain, pollMs } = useNetwork();
  return useQuery({
    queryKey: ["walletUsdc", connection?.rpcEndpoint, chain?.mint.toBase58(), owner?.toBase58()],
    queryFn: async () => {
      const info = await connection!.getAccountInfo(usdcAccount(chain!, owner!), "confirmed");
      if (!info) return 0n;
      // SPL token account layout: mint (32 bytes), owner (32 bytes), amount (u64, little endian).
      const data = info.data;
      if (data.length < 72 || !data.subarray(0, 32).equals(chain!.mint.toBuffer())) throw new Error("The wallet's test USDC account has an unexpected layout.");
      return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
    },
    enabled: connection !== null && chain !== null && owner !== null,
    refetchInterval: pollMs * 2,
  });
}
