// Which Solana network the app is connected to. The guardian's /config names a cluster; the RPC endpoint's
// genesis hash says which network it really is. The public networks have fixed genesis hashes.
import type { Cluster } from "@ballmark/sdk/api-types";

export const GENESIS = {
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dJZ1KD",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  testnet: "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
} as const;

export type NetworkName = "localnet" | "devnet" | "testnet" | "custom";

export type Network =
  /** Ballmark is a test-network prototype; the app refuses to run against mainnet. */
  | { kind: "mainnet" }
  | { kind: "test"; name: NetworkName; testWallet: boolean; pollMs: number };

/**
 * The browser test wallet keeps its key in localStorage, so it is offered only where funds have no value: a
 * local validator (any genesis hash that is not a public network) and devnet (its known genesis hash).
 * This is a user-experience guard, not a security control.
 */
export function identifyNetwork(cluster: Cluster, genesisHash: string): Network {
  if (genesisHash === GENESIS.mainnet) return { kind: "mainnet" };
  if (genesisHash === GENESIS.devnet) return { kind: "test", name: "devnet", testWallet: true, pollMs: 4000 };
  if (genesisHash === GENESIS.testnet) return { kind: "test", name: "testnet", testWallet: false, pollMs: 4000 };
  if (cluster === "localnet") return { kind: "test", name: "localnet", testWallet: true, pollMs: 2000 };
  return { kind: "test", name: "custom", testWallet: false, pollMs: 4000 };
}

export const networkLabel: Record<NetworkName, string> = { localnet: "Localnet", devnet: "Devnet", testnet: "Testnet", custom: "Custom network" };

/** Solana Explorer link for an address or a transaction on the given network. */
export function explorerUrl(kind: "address" | "tx", id: string, network: Network | null, rpcUrl: string | undefined): string | null {
  if (network?.kind !== "test") return null;
  const base = `https://explorer.solana.com/${kind}/${id}`;
  if (network.name === "devnet" || network.name === "testnet") return `${base}?cluster=${network.name}`;
  return rpcUrl ? `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}` : null;
}
