// The deployment the app talks to: public configuration from the guardian API, an RPC connection to the
// endpoint it names, and the network identified by that endpoint's genesis hash.
import type { PublicConfig } from "@ballmark/sdk/api-types";
import { type ChainConfig, chainConfig, rpcFetch } from "@ballmark/sdk";
import { Connection } from "@solana/web3.js";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { api, type ApiFailure } from "../lib/api";
import { identifyNetwork, type Network } from "../lib/network";

interface NetworkValue {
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
  /** Polling interval for live data: 2 s on a local validator, 4 s elsewhere. */
  pollMs: number;
}

const NetworkContext = createContext<NetworkValue | null>(null);

export function NetworkProvider({ children }: { children: ReactNode }) {
  const config = useQuery<PublicConfig, ApiFailure>({
    queryKey: ["config"],
    queryFn: ({ signal }) => api.config(signal),
    staleTime: 5 * 60_000,
    refetchInterval: (q) => (q.state.data ? false : 5_000),
  });
  const rpcUrl = config.data?.rpcUrl;
  // Each RPC request gets a time limit (web3.js sets none) and two retries for network errors and HTTP 502 to 504.
  const connection = useMemo(() => (rpcUrl ? new Connection(rpcUrl, { commitment: "confirmed", fetch: rpcFetch({ timeoutMs: 15_000, retries: 2 }) }) : null), [rpcUrl]);
  const chain = useMemo(() => (config.data ? chainConfig(config.data) : null), [config.data]);
  const genesis = useQuery({
    queryKey: ["genesis", rpcUrl],
    queryFn: () => connection!.getGenesisHash(),
    enabled: connection !== null,
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.data ? false : 5_000),
  });
  const cluster = config.data?.cluster;
  const network = useMemo(() => (cluster && genesis.data ? identifyNetwork(cluster, genesis.data) : null), [cluster, genesis.data]);
  const pollMs = network?.kind === "test" ? network.pollMs : 4000;
  // History, events and claims change slowly; on public networks they are read less often to spare the RPC and the API.
  const slowPollMs = network?.kind === "test" && network.name === "localnet" ? pollMs * 2 : pollMs * 4;

  const value = useMemo<NetworkValue>(
    () => ({ config, connection, chain, network, rpcError: genesis.error, pollMs, slowPollMs }),
    [config, connection, chain, network, genesis.error, pollMs, slowPollMs],
  );
  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

export function useNetwork(): NetworkValue {
  const v = useContext(NetworkContext);
  if (!v) throw new Error("useNetwork outside NetworkProvider");
  return v;
}
