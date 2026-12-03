// Configuration of the hackathon prototype. Price unit: 1.000000 = 1 million EUR, so a price in E6 units equals a
// transfer fee in whole euros.
import path from "path";
import { fileURLToPath } from "url";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import * as L from "./percolator/index.ts";

export const E6 = 1_000_000n;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Runtime state (deployment records, guardian state, transfer claims and documents). Never committed. */
export const DATA = process.env.BALLMARK_DATA ?? path.join(ROOT, "data");
export const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";

/** Genesis hashes of the public clusters. A local validator has a random one. */
export const GENESIS = { devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" } as const;
export type ClusterName = "localnet" | "devnet" | "custom";
/** The cluster an endpoint serves, from its genesis hash (null: not known). Mainnet-beta is refused. An unknown
 *  genesis counts as a local validator only when the host name is exactly a loopback address: an SSH tunnel to devnet
 *  on 127.0.0.1 still reports the devnet genesis. */
export function clusterOf(rpc: string, genesis: string | null): ClusterName | null {
  if (genesis === GENESIS.mainnet) throw new Error(`${rpc} serves mainnet-beta; this prototype runs on localnet and devnet only`);
  if (genesis === null) return null;
  if (genesis === GENESIS.devnet) return "devnet";
  let host = ""; try { host = new URL(rpc).hostname; } catch { /* not a URL */ }
  return ["127.0.0.1", "localhost", "[::1]"].includes(host) ? "localnet" : "custom";
}
async function genesisHash(rpc: string): Promise<string | null> {
  try {
    const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }) });
    const j = await res.json() as { result?: unknown };
    return typeof j.result === "string" ? j.result : null;
  } catch { return null; }
}
/** Decided once at start from the node's genesis hash. SOLANA_CLUSTER names the cluster when the node cannot be
 *  reached (for example in unit tests); when the node answers, the two must agree. */
async function detectCluster(): Promise<ClusterName> {
  const named = process.env.SOLANA_CLUSTER;
  if (named !== undefined && !["localnet", "devnet", "custom"].includes(named)) throw new Error(`SOLANA_CLUSTER must be localnet, devnet or custom, got "${named}"`);
  const found = clusterOf(RPC, await genesisHash(RPC));
  if (named && found && named !== found) throw new Error(`SOLANA_CLUSTER is ${named}, but ${RPC} serves ${found}`);
  const cluster = (named as ClusterName | undefined) ?? found;
  if (!cluster) throw new Error(`could not read the genesis hash from ${RPC}; start the node, or set SOLANA_CLUSTER (localnet, devnet or custom)`);
  return cluster;
}
export const CLUSTER: ClusterName = await detectCluster();
export const IS_LOCAL = CLUSTER === "localnet";
/** RPC endpoint published to browsers in GET /config. Off localnet it must be set: the guardian's own endpoint can
 *  carry a private API key. null when it is missing. */
export const PUBLIC_RPC: string | null = process.env.PUBLIC_RPC_URL ?? (IS_LOCAL ? RPC : null);
/** Whether a proposal's document may be downloaded from private and loopback addresses (and over http). Only for a
 *  local test document server: on by default on localnet only. */
export const DOCUMENTS_ALLOW_PRIVATE_HOSTS = process.env.DOCUMENTS_ALLOW_PRIVATE_HOSTS ? process.env.DOCUMENTS_ALLOW_PRIVATE_HOSTS === "1" : IS_LOCAL;
/** Directory with percolator.so and limit_matcher.so (output of programs/build.sh). */
export const ELF_DIR = process.env.ELF_DIR ?? path.join(ROOT, "programs", "elf");
/** Fee payer, upgrade authority, Dex admin, market admin and test-USDC mint authority. Never committed. */
export const ADMIN_KEYPAIR = process.env.ADMIN_KEYPAIR ?? path.join(ROOT, ".keys", "admin-keypair.json");
export const PROGRAMS_FILE = path.join(DATA, `programs.${CLUSTER}.json`);
export const DEPLOYMENT = path.join(DATA, `deployment.${CLUSTER}.json`);

/** A non-negative integer from the environment, or `fallback` when the variable is unset. */
function envInt(name: string, fallback: number | bigint): bigint {
  const v = process.env[name];
  if (v === undefined || v === "") return BigInt(fallback);
  if (!/^\d+$/.test(v)) throw new Error(`${name} must be a non-negative integer, got "${v}"`);
  return BigInt(v);
}

/** Risk parameters: 1x only, zero funding, price-impact fee 100% (core patch C5 reuses maxInsDrawBps). */
export function marketParams(initPrice: bigint): L.MarketParams {
  return {
    initPrice,
    imBps: 10_000n, mmBps: 2_000n, minMm: 1n * E6,
    tradeFeeBps: 20n, liqFeeBps: 100n, maxMoveBps: 300n,
    maxOi: 1n,                                   // created closed; the opening sets the real cap
    maxStaleness: 9_000n,
    exitWindow: envInt("EXIT_WINDOW_SLOTS", 750),
    fundingCfg: L.packFundingCfg({ baseIntE6: 0, deadbandE6: 30_000, maxFund8hBps: 1, decaySlots: 4_800 }),
    maxFrontBps: 0n, rewardBps: 0n,
    maxInsDrawBps: 10_000n,
  };
}

const apiPort = Number(envInt("GUARDIAN_PORT", 8787));
// The end-to-end test serves its fixture document on GUARDIAN_PORT + 1.
if (apiPort < 1 || apiPort > 65_534) throw new Error(`GUARDIAN_PORT must be between 1 and 65534, got ${apiPort}`);

/** Transfer proposals (POST /fixings): proposals per client address and rolling hour (0 = no limit; off by default on
 *  localnet, where every test client is 127.0.0.1), and proposals that may wait for a decision at the same time. */
export const PROPOSALS = {
  perIpPerHour: Number(envInt("FIXINGS_PER_IP_PER_HOUR", IS_LOCAL ? 0 : 5)),
  maxOpen: Number(envInt("FIXINGS_MAX_OPEN", 20)),
};

export const GUARDIAN = {
  oiCapUsd: 25_000n * E6,        // nominal open-interest cap; maxOi (units) = oiCapUsd / mark
  tickMs: Number(envInt("GUARDIAN_TICK_MS", 1_000)),
  crankSlots: 25n,               // follower update at most every ~10 s while there is premium
  heartbeatSlots: 150n,          // otherwise re-send the mark every ~1 min (staleness limit is 9,000 slots)
  apiPort,
  apiHost: process.env.GUARDIAN_HOST || "127.0.0.1",
  /** Behind a reverse proxy: take the client address from the last X-Forwarded-For entry (the proxy's own). */
  trustProxy: process.env.GUARDIAN_TRUST_PROXY === "1",
  /** Indexer poll interval. A local validator keeps only minutes of history, so keep it short there. */
  indexerPollMs: Number(envInt("INDEXER_POLL_MS", 2_000)),
};

/** Test-token faucet (POST /faucet). A test facility: it mints worthless test USDC from the admin key. */
export const FAUCET = {
  enabled: process.env.FAUCET_ENABLED ? process.env.FAUCET_ENABLED === "1" : CLUSTER !== "custom",
  usdc: envInt("FAUCET_USDC", 10_000) * E6,
  /** SOL per grant: by airdrop on localnet, from the admin key elsewhere (0.02 SOL by default, decided by the owner). */
  solLamports: envInt("FAUCET_SOL_LAMPORTS", IS_LOCAL ? 2 * LAMPORTS_PER_SOL : 20_000_000),
  /** From the admin key, a wallet receives SOL once, and only while it holds less than this. */
  solOnlyBelowLamports: 10_000_000n,
  /** From the admin key, no SOL is given when the admin balance would fall below this (it pays oracle updates). */
  adminReserveLamports: envInt("FAUCET_ADMIN_RESERVE_LAMPORTS", 3 * LAMPORTS_PER_SOL),
  cooldownSeconds: Number(envInt("FAUCET_COOLDOWN_SECONDS", 3_600)),
  /** Grants per rolling hour: in all, with SOL, and from one client address. */
  globalPerHour: Number(envInt("FAUCET_GLOBAL_PER_HOUR", 200)),
  solPerHour: Number(envInt("FAUCET_SOL_GLOBAL_PER_HOUR", 25)),
  /** 0 = no per-address limit. Off by default on localnet, where every browser test client is 127.0.0.1. */
  perIpPerHour: Number(envInt("FAUCET_PER_IP_PER_HOUR", IS_LOCAL ? 0 : 5)),
};
