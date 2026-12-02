// Configuration of the hackathon prototype. Price unit: 1.000000 = 1 million EUR, so a price in
// E6 units equals a transfer fee in whole euros.
import path from "path";
import { fileURLToPath } from "url";
import * as L from "./percolator/index.ts";

export const E6 = 1_000_000n;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Runtime state (deployment records, guardian state, transfer claims and documents). Never committed. */
export const DATA = process.env.BALLMARK_DATA ?? path.join(ROOT, "data");
export const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
export const IS_LOCAL = /127\.0\.0\.1|localhost/.test(RPC);
export const CLUSTER = IS_LOCAL ? "localnet" : /devnet/.test(RPC) ? "devnet" : "custom";
/** Directory with percolator.so and limit_matcher.so (output of programs/build.sh). */
export const ELF_DIR = process.env.ELF_DIR ?? path.join(ROOT, "programs", "elf");
/** Fee payer, upgrade authority, Dex admin, market admin and test-USDC mint authority. Never committed. */
export const ADMIN_KEYPAIR = process.env.ADMIN_KEYPAIR ?? path.join(ROOT, ".keys", "admin-keypair.json");
export const PROGRAMS_FILE = path.join(DATA, `programs.${CLUSTER}.json`);
export const DEPLOYMENT = path.join(DATA, `deployment.${CLUSTER}.json`);

/** Risk parameters: 1x only, zero funding, price-impact fee 100% (core patch C5 reuses maxInsDrawBps). */
export function marketParams(initPrice: bigint): L.MarketParams {
  return {
    initPrice,
    imBps: 10_000n, mmBps: 2_000n, minMm: 1n * E6,
    tradeFeeBps: 20n, liqFeeBps: 100n, maxMoveBps: 300n,
    maxOi: 1n,                                   // created closed; the opening sets the real cap
    maxStaleness: 9_000n,
    exitWindow: BigInt(process.env.EXIT_WINDOW_SLOTS ?? 750),
    fundingCfg: L.packFundingCfg({ baseIntE6: 0, deadbandE6: 30_000, maxFund8hBps: 1, decaySlots: 4_800 }),
    maxFrontBps: 0n, rewardBps: 0n,
    maxInsDrawBps: 10_000n,
  };
}

export const GUARDIAN = {
  oiCapUsd: 25_000n * E6,        // nominal open-interest cap; maxOi (units) = oiCapUsd / mark
  tickMs: Number(process.env.GUARDIAN_TICK_MS ?? 1_000),
  crankSlots: 25n,               // follower update at most every ~10 s while there is premium
  heartbeatSlots: 150n,          // otherwise re-send the mark every ~1 min (staleness limit is 9,000 slots)
  apiPort: Number(process.env.GUARDIAN_PORT ?? 8787),
};
