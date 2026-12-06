// Ballmark agents: the operator's test market maker and two activity bots in one process. They are ordinary clients
// of the protocol: the public SDK, the guardian's public API (GET /config, /state, /book, POST /faucet) and their own
// wallets; no admin key, no operator session.
//
//   node --import tsx agents/src/main.ts        (pnpm agents)
//
// Environment: GUARDIAN_URL (default http://127.0.0.1:GUARDIAN_PORT, 8787), AGENTS_RPC_URL (default SOLANA_RPC_URL, else
// the public RPC endpoint of GET /config), AGENTS_RPC_MAX_RPS (default 3), BALLMARK_DATA (default ./data), MM_KEYPAIR (default BALLMARK_DATA/market-maker.json),
// AGENTS_ROUND_MS (10000), AGENTS_PORT (8789). On SIGTERM or SIGINT it finishes the round, cancels every agent's
// orders (3 attempts each) and exits 0.
import path from "path";
import { fileURLToPath } from "url";
import { Connection } from "@solana/web3.js";
import { createApiClient } from "../../src/sdk/api-client.ts";
import { chainConfig } from "../../src/sdk/config.ts";
import { rpcFetch } from "../../src/sdk/rpc.ts";
import type { PublicConfig } from "../../src/sdk/api-types.ts";
import { errorText, redactUrls } from "../../src/redact.ts";
import { startControlApi } from "./control-api.ts";
import { operatorAccounts, roster } from "./roster.ts";
import { agentsDir, loadOrCreateKeypair, writeDisclosure } from "./store.ts";
import { Supervisor } from "./supervisor.ts";

const log = (s: string) => console.log(`${new Date().toISOString()} [agents] ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function int(name: string, fallback: number, min: number, max: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${v}"`);
  return n;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = process.env.BALLMARK_DATA ?? path.join(ROOT, "data");
const GUARDIAN_URL = process.env.GUARDIAN_URL ?? `http://127.0.0.1:${int("GUARDIAN_PORT", 8787, 1, 65_535)}`;
const ROUND_MS = int("AGENTS_ROUND_MS", 10_000, 1_000, 600_000), PORT = int("AGENTS_PORT", 8789, 1, 65_535);

const STARTED = Date.now();
// The control API answers first, from memory, before anything reads the chain or asks the faucet.
let sup: Supervisor | null = null;
const server = await startControlApi(() => sup, { startedAt: STARTED, botIds: ["activity-1", "activity-2"] }, PORT);
log(`control API on 127.0.0.1:${PORT}`);

let stopping = false, loop: Promise<void> | null = null;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, async () => {
  if (stopping) return;
  stopping = true;
  log(`${sig}: stopping`);
  if (sup) {
    sup.stop();
    await loop;
    await sup.cancelAll();
    sup.persist();
  }
  server.close();
  log("stopped");
  process.exit(0);
});

const keys = path.join(agentsDir(DATA), "keys");
const defs = roster({
  maker: loadOrCreateKeypair(process.env.MM_KEYPAIR ?? path.join(DATA, "market-maker.json"), "market maker keypair"),
  bots: [loadOrCreateKeypair(path.join(keys, "activity-1.json"), "activity bot keypair"), loadOrCreateKeypair(path.join(keys, "activity-2.json"), "activity bot keypair")],
});
if (writeDisclosure(DATA, operatorAccounts(defs))) log(`wrote ${path.join(agentsDir(DATA), "operator-accounts.json")}`);

const api = createApiClient(GUARDIAN_URL);
let pub: PublicConfig | null = null;
while (!pub && !stopping) {
  try { pub = await api.config(); } catch (e) { log(`waiting for the guardian at ${redactUrls(GUARDIAN_URL)}: ${errorText(e)}`); await sleep(5_000); }
}
if (pub && !stopping) {
  const cfg = chainConfig(pub);
  // The operator's own endpoint when there is one: a rate-limited public endpoint can keep the maker from quoting. The
  // agents use well under one request a second, capped by AGENTS_RPC_MAX_RPS so that they leave the guardian its budget.
  const rpc = process.env.AGENTS_RPC_URL || process.env.SOLANA_RPC_URL || pub.rpcUrl;
  const source = process.env.AGENTS_RPC_URL ? "AGENTS_RPC_URL" : process.env.SOLANA_RPC_URL ? "SOLANA_RPC_URL (the operator's endpoint)" : "the public endpoint of GET /config";
  log(`RPC source: ${source}`); // the source only, never the address: it can carry an API key
  const conn = new Connection(rpc, { commitment: "confirmed", fetch: rpcFetch({ maxRps: int("AGENTS_RPC_MAX_RPS", 3, 0, 1_000) }) });
  const s = new Supervisor({ conn, api, cfg, pub, data: DATA, roundMs: ROUND_MS, startedAt: STARTED });
  await s.load(defs);
  sup = s;
  log(`${pub.cluster} market ${pub.market.player.name} (${cfg.market.toBase58()}), RPC ${redactUrls(rpc)}; agents: ${defs.map((d) => `${d.id} ${d.keypair.publicKey.toBase58()}`).join(", ")}`);
  loop = s.run();
}
