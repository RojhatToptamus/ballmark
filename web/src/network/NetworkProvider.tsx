// The market the app talks to: its public configuration from the guardian API, an RPC connection to the endpoint it
// names, and the network identified by that endpoint's genesis hash. One market is selected at a time (the market
// page selects its own); every market-scoped read, transaction and signing prompt uses the selected market. A page
// that shows several markets at once (the portfolio) wraps each market's part in a MarketScope: inside it, the same
// reads and transactions use that market.
import type { PublicConfig } from "@ballmark/sdk/api-types";
import { type ChainConfig, chainConfig, type ConfigCheck, rpcFetch, verifyChainConfig } from "@ballmark/sdk";
import { Connection } from "@solana/web3.js";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { api, type ApiFailure } from "../lib/api";
import { identifyNetwork, type Network } from "../lib/network";

interface NetworkValue {
  /** The selected market's slug; null: the guardian's default market. */
  market: string | null;
  selectMarket: (slug: string | null) => void;
  config: UseQueryResult<PublicConfig, ApiFailure>;
  /** Null until /config has answered. */
  connection: Connection | null;
  /** The deployment's addresses as public keys. Null until /config has answered. */
  chain: ChainConfig | null;
  /** Null until the RPC endpoint has told us its genesis hash. */
  network: Network | null;
  /** Set when the RPC endpoint from /config does not answer. */
  rpcError: Error | null;
  /** Interval for history, events and claims: twice the poll interval on a local validator, four times elsewhere. */
  slowPollMs: number;
  /** Why this deployment's configuration is refused (programs other than the build pins), or null. */
  mismatch: string | null;
  /** Polling interval for live data: 2 s on a local validator, 4 s elsewhere. */
  pollMs: number;
  /**
   * The one-time check of the configuration against the chain (SDK verifyChainConfig): the programs, the Dex, the
   * vault and the market must exist as /config describes them. Null until it has answered. Nothing is signed unless
   * it reports ok.
   */
  chainCheck: ConfigCheck | null;
  /** Set when the RPC node did not answer the check. */
  chainCheckError: Error | null;
}

const NetworkContext = createContext<NetworkValue | null>(null);

/** The refusal when verifyChainConfig reports a problem. */
export const CONFIG_MISMATCH = "This deployment's configuration does not match the chain";

/** A market's public configuration (null: the guardian's default market). Every reader of one market shares it. */
export const configQuery = (market: string | null) => ({
  queryKey: ["config", market],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.config(market, signal),
  staleTime: 5 * 60_000,
  refetchInterval: (q: { state: { data: unknown } }) => (q.state.data ? false : 5_000),
});

const connections = new Map<string, Connection>();
/**
 * One connection per RPC endpoint, shared by every market that names it. Each RPC request gets a time limit (web3.js
 * sets none) and two retries for network errors and HTTP 502 to 504.
 */
export function connectionFor(rpcUrl: string): Connection {
  let c = connections.get(rpcUrl);
  if (!c) connections.set(rpcUrl, (c = new Connection(rpcUrl, { commitment: "confirmed", fetch: rpcFetch({ timeoutMs: 15_000, retries: 2 }) })));
  return c;
}

const chains = new WeakMap<PublicConfig, ChainConfig>();
/** The deployment's addresses as public keys, computed once per configuration answer. */
export function chainFor(config: PublicConfig): ChainConfig {
  let c = chains.get(config);
  if (!c) chains.set(config, (c = chainConfig(config)));
  return c;
}

export function NetworkProvider({ children }: { children: ReactNode }) {
  const [market, selectMarket] = useState<string | null>(null);
  const value = useNetworkValue(market, selectMarket);
  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

/**
 * The network value of one market, for a part of a page that shows several markets. Reads, transactions and dialogs
 * inside it use this market; selecting a market still selects it for the whole app.
 */
export function MarketScope({ market, children }: { market: string | null; children: ReactNode }) {
  const { selectMarket } = useNetwork();
  const value = useNetworkValue(market, selectMarket);
  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

function useNetworkValue(market: string | null, selectMarket: (slug: string | null) => void): NetworkValue {
  const config = useQuery<PublicConfig, ApiFailure>(configQuery(market));
  const rpcUrl = config.data?.rpcUrl;
  const connection = rpcUrl ? connectionFor(rpcUrl) : null;
  const chain = config.data ? chainFor(config.data) : null;
  const mismatch = useMemo(() => (config.data ? pinMismatch(config.data.programs) : null), [config.data]);
  const genesis = useQuery({
    queryKey: ["genesis", rpcUrl],
    queryFn: () => connection!.getGenesisHash(),
    enabled: connection !== null,
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.data ? false : 5_000),
  });
  const cluster = config.data?.cluster;
  const network = useMemo(() => (cluster && genesis.data ? identifyNetwork(cluster, genesis.data) : null), [cluster, genesis.data]);
  const chainCheck = useQuery<ConfigCheck, Error>({
    queryKey: ["chainCheck", rpcUrl, config.data],
    queryFn: () => verifyChainConfig(connection!, chain!),
    enabled: connection !== null && chain !== null && network?.kind === "test",
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.data ? false : 5_000),
  });
  const pollMs = network?.kind === "test" ? network.pollMs : 4000;
  // History, events and claims change slowly; on public networks they are read less often to spare the RPC and the API.
  const slowPollMs = network?.kind === "test" && network.name === "localnet" ? pollMs * 2 : pollMs * 4;

  return useMemo<NetworkValue>(
    () => ({ market, selectMarket, config, connection, chain, network, rpcError: genesis.error, pollMs, slowPollMs, mismatch, chainCheck: chainCheck.data ?? null, chainCheckError: chainCheck.data ? null : chainCheck.error }),
    [market, selectMarket, config, connection, chain, network, genesis.error, pollMs, slowPollMs, mismatch, chainCheck.data, chainCheck.error],
  );
}

export function useNetwork(): NetworkValue {
  const v = useContext(NetworkContext);
  if (!v) throw new Error("useNetwork outside NetworkProvider");
  return v;
}

/**
 * A build for a public network can pin the program IDs it expects (VITE_PROGRAM_PERCOLATOR and
 * VITE_PROGRAM_LIMIT_MATCHER). A configuration that names other programs is refused, so a changed or compromised
 * market service cannot point the app at other programs. Without pins, nothing is checked here.
 */
function pinMismatch(programs: { percolator: string; limitMatcher: string }): string | null {
  const pins = { percolator: import.meta.env.VITE_PROGRAM_PERCOLATOR as string | undefined, limitMatcher: import.meta.env.VITE_PROGRAM_LIMIT_MATCHER as string | undefined };
  if ((pins.percolator && pins.percolator !== programs.percolator) || (pins.limitMatcher && pins.limitMatcher !== programs.limitMatcher))
    return "This deployment names programs other than the ones this build expects, so the app does not use it.";
  return null;
}
