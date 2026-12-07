// The wallet in every market of the deployment. Each market has its own trading account, read from chain at the SDK's
// derived addresses. The queries are the ones that the market's own pages use (network/queries.ts), so a market
// scope inside the portfolio reads the same cached answers.
import type { MarketSummary, PublicConfig } from "@ballmark/sdk/api-types";
import type { TradingAccountKeys, UserSnapshot } from "@ballmark/sdk";
import type { PublicKey } from "@solana/web3.js";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import type { ApiFailure } from "../../lib/api";
import type { WalletHistory } from "../../lib/pnl";
import { useMarkets } from "../../markets/useMarkets";
import { chainFor, configQuery, connectionFor, useNetwork } from "../../network/NetworkProvider";
import { tradingAccountsQuery, userSnapshotQuery, walletHistoryQuery } from "../../network/queries";

export interface MarketAccount {
  market: MarketSummary;
  config: UseQueryResult<PublicConfig, ApiFailure>;
  /** The wallet's trading accounts in this market; `portfolio` is null when it has none. */
  accounts: UseQueryResult<TradingAccountKeys>;
  /** Read only for a market where the wallet has a trading account. */
  snapshot: UseQueryResult<UserSnapshot>;
  /** The wallet's indexed history in this market. The faucet's grants are recorded in one market's history. */
  history: UseQueryResult<WalletHistory>;
}

export function useMarketAccounts(owner: PublicKey | null): { markets: UseQueryResult<MarketSummary[], ApiFailure>; rows: MarketAccount[] } {
  const { pollMs, slowPollMs } = useNetwork();
  const markets = useMarkets();
  const list = markets.data ?? [];
  const configs = useQueries({ queries: list.map((m) => configQuery(m.slug)) }) as UseQueryResult<PublicConfig, ApiFailure>[];
  const scopes = configs.map((c) => ({ connection: c.data ? connectionFor(c.data.rpcUrl) : null, chain: c.data ? chainFor(c.data) : null }));
  const accounts = useQueries({ queries: scopes.map((scope) => tradingAccountsQuery(scope, owner, pollMs)) });
  const snapshots = useQueries({
    queries: scopes.map((scope, i) => {
      const keys = accounts[i].data;
      const q = userSnapshotQuery(scope, owner, keys, pollMs);
      return { ...q, enabled: q.enabled && !!keys?.portfolio };
    }),
  });
  const histories = useQueries({ queries: list.map((m) => walletHistoryQuery(m.slug, owner, slowPollMs)) });
  return { markets, rows: list.map((market, i) => ({ market, config: configs[i], accounts: accounts[i], snapshot: snapshots[i], history: histories[i] })) };
}
