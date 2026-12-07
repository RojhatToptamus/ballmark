// Configuration of the hackathon prototype. Price unit: 1.000000 = 1 million USD, so a price in E6 units equals a
// transfer fee in whole US dollars.
import { redactUrls } from "./redact.ts";
import path from "path";
import { fileURLToPath } from "url";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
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
  if (genesis === GENESIS.mainnet) throw new Error(`${redactUrls(rpc)} serves mainnet-beta; this prototype runs on localnet and devnet only`);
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
  if (named && found && named !== found) throw new Error(`SOLANA_CLUSTER is ${named}, but ${redactUrls(RPC)} serves ${found}`);
  const cluster = (named as ClusterName | undefined) ?? found;
  if (!cluster) throw new Error(`could not read the genesis hash from ${redactUrls(RPC)}; start the node, or set SOLANA_CLUSTER (localnet, devnet or custom)`);
  return cluster;
}
export const CLUSTER: ClusterName = await detectCluster();
export const IS_LOCAL = CLUSTER === "localnet";
/** The guardian's second endpoint: first for the API reads, second for the loop (with its transactions) and the
 *  indexer (chain.ts guardianFailover). null: none. It can carry an API key: it is never published, and messages name
 *  no URL. When the node answers at start, it must serve the same cluster. */
export const READ_RPC: string | null = process.env.READ_RPC_URL || null;
if (READ_RPC) {
  const found = clusterOf(READ_RPC, await genesisHash(READ_RPC));
  if (found && found !== CLUSTER) throw new Error(`READ_RPC_URL serves ${found}, but the guardian runs on ${CLUSTER}`);
}
/** Requests per second on READ_RPC_URL (default 5, 0 = no spacing). Keep
 *  it, plus the agents' AGENTS_RPC_MAX_RPS on the same key, below the provider's limit: above it, every read fails. */
export const READ_RPC_MAX_RPS = Number(envInt("READ_RPC_MAX_RPS", 5));
/** The guardian's last endpoint, after SOLANA_RPC_URL and READ_RPC_URL, at 3 requests per second (below the public
 *  devnet endpoint's limit). Default: the public devnet endpoint on devnet, none elsewhere; empty = none. */
export const LAST_RESORT_RPC: string | null = (process.env.LAST_RESORT_RPC_URL ?? (CLUSTER === "devnet" ? "https://api.devnet.solana.com" : "")) || null;
export const LAST_RESORT_RPC_MAX_RPS = 3;
if (LAST_RESORT_RPC) {
  const found = clusterOf(LAST_RESORT_RPC, await genesisHash(LAST_RESORT_RPC));
  if (found && found !== CLUSTER) throw new Error(`LAST_RESORT_RPC_URL serves ${found}, but the guardian runs on ${CLUSTER}`);
}
/** RPC endpoint published to browsers in GET /config. Off localnet it must be set: the guardian's own endpoint can
 *  carry a private API key. null when it is missing. */
export const PUBLIC_RPC: string | null = process.env.PUBLIC_RPC_URL ?? (IS_LOCAL ? RPC : null);
/** Whether a proposal's document may be downloaded from private and loopback addresses (and over http). Only for a
 *  local test document server: on by default on localnet only. */
export const DOCUMENTS_ALLOW_PRIVATE_HOSTS = process.env.DOCUMENTS_ALLOW_PRIVATE_HOSTS ? process.env.DOCUMENTS_ALLOW_PRIVATE_HOSTS === "1" : IS_LOCAL;
/** Directory with percolator.so, limit_matcher.so, ewma_oracle.so and fixing_feed.so (output of programs/build.sh). */
export const ELF_DIR = process.env.ELF_DIR ?? path.join(ROOT, "programs", "elf");
/** Fee payer, upgrade authority, Dex admin, market admin and test-USDC mint authority. Never committed. */
export const ADMIN_KEYPAIR = process.env.ADMIN_KEYPAIR ?? path.join(ROOT, ".keys", "admin-keypair.json");
/** Tests only: confirmation poll interval of Chain.send in ms (for example 50 on a fast local validator). Unset, the
 *  SDK's default schedule applies, as in production. */
export const TX_POLL_MS = process.env.TX_POLL_MS ? Number(envInt("TX_POLL_MS", 0)) : undefined;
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

/** On-chain oracle and verified transfer fees (docs/ORACLE.md).
 *  Solana: the Wormhole core program that verifies messages, and the EVM contract whose messages a market's feed
 *  accepts (fixed when the market is created). EVM: where the guardian submits assertions and relays from; without
 *  EVM_RPC_URL the guardian neither submits nor relays, and a verified fee reaches Solana only if somebody else relays. */
const DEVNET_WORMHOLE = "3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5", SEPOLIA_WORMHOLE_CHAIN = 10002;
/** Emitter of the test messages that tests sign themselves on a local validator (src/oracle/test-guardian.ts). */
export const LOCAL_TEST_EMITTER = `0x${"ba11".repeat(10)}`;
const evmAddress = (name: string): string | null => {
  const v = process.env[name];
  if (!v) return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} must be an EVM address (0x and 40 hex digits), got "${v}"`);
  return v;
};
export const ORACLE = {
  wormholeProgram: new PublicKey(process.env.WORMHOLE_PROGRAM ?? DEVNET_WORMHOLE),
  emitterChain: Number(envInt("WORMHOLE_EMITTER_CHAIN", SEPOLIA_WORMHOLE_CHAIN)),
  /** TransferFeeOracle on the EVM chain. Required to create a market off localnet. */
  transferFeeOracle: evmAddress("TRANSFER_FEE_ORACLE"),
  evmRpc: process.env.EVM_RPC_URL || null,
  /** Pays EVM gas and posts the bond of assertions the guardian submits. Holds no authority over any result. */
  evmPrivateKey: process.env.EVM_PRIVATE_KEY || null,
  wormholescan: process.env.WORMHOLESCAN_API ?? "https://api.testnet.wormholescan.io",
  /** EVM polling interval, and the block where the search for assertions starts when no progress is stored. */
  evmPollMs: Number(envInt("EVM_POLL_MS", 10_000)),
  evmFromBlock: process.env.EVM_FROM_BLOCK ? Number(envInt("EVM_FROM_BLOCK", 0)) : null,
  /** EVM_CONFIRMATIONS: blocks the relay's event scan stays behind the head (default 5). */
  evmConfirmations: Number(envInt("EVM_CONFIRMATIONS", 5)),
  /** The feed counts as fresh for this many slots after a price or a touch: the length of the tail of a fixing. */
  maxFeedAgeSlots: 150n,
};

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
  /** Follower update while there is premium, at most every GUARDIAN_CRANK_SLOTS slots (default 150, about 1 min).
   *  EwmaOracle steps by min(dt, 4,800) / 4,800 of the premium, so a slower crank takes larger steps along almost the
   *  same path; every crank that moves the mark is followed by a keeper run, which is the main cost. */
  crankSlots: envInt("GUARDIAN_CRANK_SLOTS", 150),
  heartbeatSlots: 150n,          // otherwise re-send the mark every ~1 min (staleness limit is 9,000 slots)
  /** RefreshLeg instructions per keeper transaction (one fee instead of one per position). */
  refreshBatch: Number(envInt("GUARDIAN_REFRESH_BATCH", 15)),
  apiPort,
  apiHost: process.env.GUARDIAN_HOST || "127.0.0.1",
  /** Behind a reverse proxy: take the client address from the last X-Forwarded-For entry (the proxy's own). */
  trustProxy: process.env.GUARDIAN_TRUST_PROXY === "1",
  /** Indexer poll interval. A local validator keeps only minutes of history, so keep it short there. */
  indexerPollMs: Number(envInt("INDEXER_POLL_MS", 2_000)),
  /** Graceful stop (SIGTERM): how long the running tick and API requests may take before the process exits anyway.
   *  Keep it below the service's TimeoutStopSec. */
  stopTimeoutMs: Number(envInt("GUARDIAN_STOP_TIMEOUT_MS", 20_000)),
};

/** Operations health (GET /health/ops): the levels below which the operator must act. */
export const OPS = {
  minAdminLamports: envInt("OPS_MIN_ADMIN_LAMPORTS", 2 * LAMPORTS_PER_SOL),
  minRelayWei: envInt("OPS_MIN_RELAY_WEI", 10_000_000_000_000_000n), // 0.01 ETH
  maxOracleAgeSlots: 600,
  /** A claim under review this long after its assertion is disputed or stuck (the challenge period is minutes). */
  maxReviewSeconds: Number(envInt("OPS_MAX_REVIEW_SECONDS", 1_800)),
  maxDeliverySeconds: 900,
};

/** Self-service transfer fees on a market of a fictional player (src/guardian/demo-transfers.ts). The operator turns the
 *  feature on and off on the operator page (stored in the guardian's store); these are its fixed limits. */
export const DEMO_TRANSFERS = {
  minFactorBps: envInt("DEMO_FEE_MIN_BPS", 5_000),   // 0.5 times the mark
  maxFactorBps: envInt("DEMO_FEE_MAX_BPS", 20_000),  // 2 times the mark
  cooldownSeconds: Number(envInt("DEMO_FEE_COOLDOWN_SECONDS", 1_800)),
  /** Submissions, EVM fees (wei) and outstanding bonds the self-service may use (24-hour windows for the first two). */
  maxPerDay: Number(envInt("DEMO_FEE_MAX_PER_DAY", 6)),
  maxWeiPerDay: envInt("DEMO_FEE_MAX_WEI_PER_DAY", 20_000_000_000_000_000n), // 0.02 ETH
  maxOpenBonds: Number(envInt("DEMO_FEE_MAX_OPEN_BONDS", 2)),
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
