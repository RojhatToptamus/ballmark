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
export const IS_LOCAL = /127\.0\.0\.1|localhost/.test(RPC);
export const CLUSTER = IS_LOCAL ? "localnet" : /devnet/.test(RPC) ? "devnet" : "custom";
/** RPC endpoint published to browsers in GET /config. It can differ from the endpoint the guardian uses. */
export const PUBLIC_RPC = process.env.PUBLIC_RPC_URL ?? RPC;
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
