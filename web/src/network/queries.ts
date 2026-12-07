// Live data. Guardian API reads poll at the network's interval; chain reads go straight to the RPC endpoint.
import { type ChainConfig, findTradingAccounts, type MarketView, marketView, readUserSnapshot, type TradingAccountKeys, type UserSnapshot } from "@ballmark/sdk";
import type { Activity, AuctionState, BookSnapshot, Health, MarketEvent, MarketState, MarkHistory, Page, Trade, TransferClaimView } from "@ballmark/sdk/api-types";
import type { Connection, PublicKey } from "@solana/web3.js";
import { type InfiniteData, useInfiniteQuery, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api, type ApiFailure } from "../lib/api";
import { withChain } from "../lib/market";
import type { WalletHistory } from "../lib/pnl";
import { useNetwork } from "./NetworkProvider";

export function useMarketState() {
  const { market, pollMs } = useNetwork();
  return useQuery<MarketState, ApiFailure>({ queryKey: ["state", market], queryFn: ({ signal }) => api.state(market, signal), refetchInterval: pollMs });
}

/** The market account read straight from the chain, only while the market service does not answer. */
function useChainMarket(enabled: boolean) {
  const { connection, chain, pollMs } = useNetwork();
  return useQuery<MarketView>({
    queryKey: ["chainMarket", connection?.rpcEndpoint, chain?.market.toBase58()],
    queryFn: async () => {
      const { context, value } = await connection!.getAccountInfoAndContext(chain!.market, "confirmed");
      if (!value) throw new Error(`market account ${chain!.market.toBase58()} not found`);
      return marketView(chain!.market, value.data, BigInt(context.slot));
    },
    enabled: enabled && connection !== null && chain !== null,
    refetchInterval: pollMs,
  });
}

/**
 * The market state to show. While the market service does not answer, the values the market account holds come
 * from the chain (see withChain), so a stale oracle still shows as paused. `fromChain` says when that is the case.
 */
export function useLiveMarketState() {
  const query = useMarketState();
  const chainMarket = useChainMarket(query.isError);
  const fromChain = query.isError && query.data !== undefined && chainMarket.data !== undefined;
  return { query, data: fromChain ? withChain(query.data!, chainMarket.data!) : query.data, fromChain };
}

export function useBook() {
  const { market, pollMs } = useNetwork();
  return useQuery<BookSnapshot, ApiFailure>({ queryKey: ["book", market], queryFn: ({ signal }) => api.book(market, signal), refetchInterval: pollMs });
}

export function useHealth() {
  const { pollMs } = useNetwork();
  return useQuery<Health, ApiFailure>({ queryKey: ["health"], queryFn: ({ signal }) => api.health(signal), refetchInterval: Math.max(pollMs, 5_000) });
}

/** Where a market's chain reads go: its RPC connection and its deployment's addresses (null until /config answered). */
export interface ChainScope { connection: Connection | null; chain: ChainConfig | null }

/** The wallet's portfolio and order book in one market, at the SDK's derived addresses. */
export const tradingAccountsQuery = ({ connection, chain }: ChainScope, owner: PublicKey | null, pollMs: number) => ({
  queryKey: ["tradingAccounts", connection?.rpcEndpoint, chain?.dex.toBase58(), owner?.toBase58()],
  queryFn: () => findTradingAccounts(connection!, chain!, owner!),
  enabled: connection !== null && chain !== null && owner !== null,
  refetchInterval: pollMs * 5,
});

/** The wallet's portfolio and order book at the SDK's derived addresses, read from chain in one RPC call. */
export function useTradingAccounts(owner: PublicKey | null) {
  const { connection, chain, pollMs } = useNetwork();
  return useQuery<TradingAccountKeys>(tradingAccountsQuery({ connection, chain }, owner, pollMs));
}

/**
 * Confirmed oracle updates, oldest first. The first read takes the latest 5,000 points; later reads ask only for the
 * points after the last one and append them, so history read once is kept.
 */
export function useMarkHistory() {
  const { market, slowPollMs } = useNetwork();
  const queryClient = useQueryClient();
  const key = ["history", "mark", market];
  return useQuery<MarkHistory, ApiFailure>({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const prev = queryClient.getQueryData<MarkHistory>(key);
      if (!prev?.points.length) return api.markHistory(market, { limit: 5_000 }, signal);
      let points = prev.points;
      for (let i = 0; i < 10; i++) {
        const next = await api.markHistory(market, { since: points[points.length - 1].slot, limit: 1_000 }, signal);
        if (next.points.length) points = [...points, ...next.points];
        if (next.points.length < 1_000) break;
      }
      return points === prev.points ? prev : { points };
    },
    refetchInterval: slowPollMs,
  });
}

export function useTrades() {
  const { market, pollMs } = useNetwork();
  return useQuery<Page<Trade>, ApiFailure>({ queryKey: ["history", "trades", market], queryFn: ({ signal }) => api.trades(market, 50, undefined, signal), refetchInterval: pollMs });
}

/** A newest-first list read page by page. Polling re-reads the pages already loaded. */
const paged = <T,>(read: (before: string | undefined, signal: AbortSignal) => Promise<Page<T>>) => ({
  queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) => read(pageParam, signal),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (last: Page<T>) => last.nextBefore ?? undefined,
});

export function useActivity(owner: PublicKey | null) {
  const { market, slowPollMs } = useNetwork();
  const key = owner?.toBase58() ?? null;
  return useInfiniteQuery<Page<Activity>, ApiFailure, InfiniteData<Page<Activity>, string | undefined>, unknown[], string | undefined>({
    queryKey: ["activity", market, key],
    ...paged((before, signal) => api.activity(market, key!, 50, before, signal)),
    enabled: key !== null,
    refetchInterval: slowPollMs,
  });
}

/** Pages of up to 500 entries; a wallet with more than this many is not derived from. */
const HISTORY_PAGES = 10;

/**
 * The wallet's whole indexed history, for derived values (entry price, P&L). Complete only when every page was
 * read and the account creation is in it: the indexer may have started after the wallet's first transactions.
 */
export function useWalletHistory(owner: PublicKey | null) {
  const { market, slowPollMs } = useNetwork();
  return useQuery<WalletHistory, ApiFailure>(walletHistoryQuery(market, owner, slowPollMs));
}

/** One market's whole indexed history of the wallet (useWalletHistory), for readers of several markets. */
export const walletHistoryQuery = (market: string | null, owner: PublicKey | null, slowPollMs: number) => {
  const key = owner?.toBase58() ?? null;
  return {
    queryKey: ["activity", market, "all", key],
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<WalletHistory> => {
      const items: Activity[] = [];
      let before: string | undefined;
      for (let i = 0; i < HISTORY_PAGES; i++) {
        const page = await api.activity(market, key!, 500, before, signal);
        items.push(...page.items);
        if (page.nextBefore === null) return { items, complete: items.some((a) => a.type === "account_created") };
        before = page.nextBefore;
      }
      return { items, complete: false };
    },
    enabled: key !== null,
    refetchInterval: slowPollMs,
  };
};

export function useEvents() {
  const { market, slowPollMs } = useNetwork();
  return useInfiniteQuery<Page<MarketEvent>, ApiFailure, InfiniteData<Page<MarketEvent>, string | undefined>, unknown[], string | undefined>({
    queryKey: ["events", market],
    ...paged((before, signal) => api.events(market, 50, before, signal)),
    refetchInterval: slowPollMs,
  });
}

/** The opening auction's indicative result on the current books. */
export function useAuction(enabled = true) {
  const { market, slowPollMs } = useNetwork();
  return useQuery<AuctionState, ApiFailure>({
    queryKey: ["auction", market],
    queryFn: ({ signal }) => api.auction(market, signal),
    // Once the market has opened, the auction's answer no longer changes.
    refetchInterval: (q) => (q.state.data?.openingPrice ? false : slowPollMs),
    enabled,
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

/** A market's transfer claims (null: the default market). Every reader of one market's claims shares this query. */
const fixingsQuery = (market: string | null, slowPollMs: number) => ({
  queryKey: ["fixings", market],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.fixings(market, signal),
  refetchInterval: Math.max(slowPollMs, 8_000),
});

export function useFixings() {
  const { market, slowPollMs } = useNetwork();
  return useQuery<TransferClaimView[], ApiFailure>(fixingsQuery(market, slowPollMs));
}

/** The transfer claims of each of these markets, one query per market, in the same order. */
export function useMarketsFixings(slugs: readonly string[]): UseQueryResult<TransferClaimView[], ApiFailure>[] {
  const { slowPollMs } = useNetwork();
  return useQueries({ queries: slugs.map((slug) => fixingsQuery(slug, slowPollMs)) });
}

export function useFixing(id: string, enabled = true) {
  const { market, pollMs } = useNetwork();
  return useQuery<TransferClaimView, ApiFailure>({ queryKey: ["fixings", market, id], queryFn: ({ signal }) => api.fixing(market, id, signal), refetchInterval: Math.max(pollMs, 4_000), enabled });
}

/**
 * Everything the app shows about one wallet, from one getMultipleAccountsInfo call: market, portfolio and position,
 * own orders, test USDC and SOL in the wallet. All values share one slot.
 */
export function useUserSnapshot(owner: PublicKey | null) {
  const { connection, chain, pollMs } = useNetwork();
  const accounts = useTradingAccounts(owner).data;
  return useQuery<UserSnapshot>(userSnapshotQuery({ connection, chain }, owner, accounts, pollMs));
}

/** One market's snapshot of the wallet (useUserSnapshot), once its trading accounts are known. */
export const userSnapshotQuery = ({ connection, chain }: ChainScope, owner: PublicKey | null, accounts: TradingAccountKeys | undefined, pollMs: number) => ({
  queryKey: ["snapshot", connection?.rpcEndpoint, chain?.market.toBase58(), owner?.toBase58(), accounts?.portfolio?.toBase58() ?? null, accounts?.book?.toBase58() ?? null],
  queryFn: () => readUserSnapshot(connection!, chain!, owner!, accounts!),
  enabled: connection !== null && chain !== null && owner !== null && accounts !== undefined,
  refetchInterval: pollMs,
});
