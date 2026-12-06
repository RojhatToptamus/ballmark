// Ballmark agents: the operator's test market makers and activity bots of every market, in one process. They are
// ordinary clients of the protocol: the public SDK, the guardian's public API (GET /markets, /m/<slug>/config, /state,
// /book, POST /faucet) and their own wallets; no admin key, no operator session. The market created before market
// slugs existed keeps its maker (MM_KEYPAIR) and two bots; every other market gets two makers and two bots, with keys
// in BALLMARK_DATA/agents/keys/<id>.json. On a retired market the agents stay blocked: the makers cancel their orders.
//
//   node --import tsx agents/src/main.ts        (pnpm agents)
//
// Environment: GUARDIAN_URL (default http://127.0.0.1:GUARDIAN_PORT, 8787), AGENTS_RPC_URL (default SOLANA_RPC_URL, else
// the public RPC endpoint of GET /config), AGENTS_RPC_MAX_RPS (default 3), BALLMARK_DATA (default ./data), MM_KEYPAIR (default BALLMARK_DATA/market-maker.json),
// AGENTS_ROUND_MS (10000), AGENTS_PORT (8789), LAST_RESORT_RPC_URL (default the public devnet endpoint on devnet, empty =
// none; 3 requests a second). On SIGTERM or SIGINT it finishes the round, cancels every agent's
// orders (3 attempts each) and exits 0.
import path from "path";
import { fileURLToPath } from "url";
import { createApiClient } from "../../src/sdk/api-client.ts";
import { chainConfig } from "../../src/sdk/config.ts";
import type { Connection } from "@solana/web3.js";
import { failoverConnection, rpcEndpoint, rpcFailover } from "../../src/sdk/rpc.ts";
import type { MarketSummary } from "../../src/sdk/api-types.ts";
import { errorText, redactUrls } from "../../src/redact.ts";
import { startControlApi } from "./control-api.ts";
import { marketRoster, operatorAccounts, roster } from "./roster.ts";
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
const sups: Supervisor[] = [];
const server = await startControlApi(() => sups, { startedAt: STARTED, botIds: [] }, PORT);
log(`control API on 127.0.0.1:${PORT}`);

let stopping = false;
const loops: Promise<void>[] = [];
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, async () => {
  if (stopping) return;
  stopping = true;
  log(`${sig}: stopping`);
  for (const s of sups) s.stop();
  await Promise.all(loops);
  for (const s of sups) { await s.cancelAll(); s.persist(); }
  server.close();
  log("stopped");
  process.exit(0);
});

const keys = path.join(agentsDir(DATA), "keys");
const api = createApiClient(GUARDIAN_URL);
let markets: MarketSummary[] | null = null;
while (!markets && !stopping) {
  try { markets = await api.markets(); } catch (e) { log(`waiting for the guardian at ${redactUrls(GUARDIAN_URL)}: ${errorText(e)}`); await sleep(5_000); }
}
if (markets && !stopping) {
  const defsOf = (m: MarketSummary) => m.slug === m.id
    ? roster({ maker: loadOrCreateKeypair(process.env.MM_KEYPAIR ?? path.join(DATA, "market-maker.json"), "market maker keypair"),
      bots: [loadOrCreateKeypair(path.join(keys, "activity-1.json"), "activity bot keypair"), loadOrCreateKeypair(path.join(keys, "activity-2.json"), "activity bot keypair")] })
    : marketRoster(m.slug, (id) => loadOrCreateKeypair(path.join(keys, `${id}.json`), "agent keypair"));
  const all = markets.map((m) => ({ m, defs: defsOf(m) }));
  if (writeDisclosure(DATA, operatorAccounts(all.flatMap((x) => x.defs)))) log(`wrote ${path.join(agentsDir(DATA), "operator-accounts.json")}`);
  let conn: Connection | null = null;
  for (const { m, defs } of all) {
    const mapi = createApiClient(`${GUARDIAN_URL}/m/${encodeURIComponent(m.slug)}`), pub = await mapi.config(), cfg = chainConfig(pub);
    if (!conn) {
      // The operator's own endpoint when there is one: a rate-limited public endpoint can keep the makers from quoting.
      // Capped by AGENTS_RPC_MAX_RPS so that the agents leave the guardian its budget.
      const rpc = process.env.AGENTS_RPC_URL || process.env.SOLANA_RPC_URL || pub.rpcUrl;
      log(`RPC source: ${process.env.AGENTS_RPC_URL ? "AGENTS_RPC_URL" : process.env.SOLANA_RPC_URL ? "SOLANA_RPC_URL (the operator's endpoint)" : "the public endpoint of GET /config"}`); // never the address: it can carry an API key
      // A failover as the guardian's: this endpoint, then SOLANA_RPC_URL (when it is another one), then
      // LAST_RESORT_RPC_URL, each step after 3 errors within 60 s, back when a higher endpoint answers its probe. One
      // transaction stays on one endpoint. Switches are logged by level, never by URL.
      const maxRps = int("AGENTS_RPC_MAX_RPS", 3, 0, 1_000), operator = process.env.SOLANA_RPC_URL ?? "";
      const lastResort = process.env.LAST_RESORT_RPC_URL ?? (pub.cluster === "devnet" ? "https://api.devnet.solana.com" : "");
      conn = failoverConnection(rpc, rpcFailover([
        { name: "primary", endpoint: rpcEndpoint(rpc, maxRps) },
        { name: "secondary", endpoint: operator && operator !== rpc ? rpcEndpoint(operator, maxRps) : null },
        { name: "public", endpoint: lastResort && lastResort !== rpc ? rpcEndpoint(lastResort, 3) : null },
      ], { log }));
    }
    const s = new Supervisor({ conn, api: mapi, cfg, pub, market: m.slug, data: DATA, roundMs: ROUND_MS, startedAt: STARTED });
    await s.load(defs);
    sups.push(s);
    log(`${pub.cluster} market ${pub.market.player.name} (${m.slug}, ${cfg.market.toBase58()}); agents: ${defs.map((d) => `${d.id} ${d.keypair.publicKey.toBase58()}`).join(", ")}`);
  }
  for (const s of sups) loops.push(s.run());
}
