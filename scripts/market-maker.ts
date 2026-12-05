// Test market maker for a Ballmark market on a test network: real LIMIT orders in its own LimitMatcher book, around
// the market's own mark (src/mm/quotes.ts). It holds test collateral only and no special rights; any user could run it.
//
//   pnpm mm fund <test USDC>   once: the admin key sends the maker 0.1 SOL for fees and mints test USDC to it; the
//                               maker creates its portfolio and book and deposits the test USDC
//   pnpm mm                    quote until stopped; on SIGINT or SIGTERM it cancels all its orders, then exits
//
// Risk controls: no quotes unless the market phase is OPEN, no quotes while a fixing runs (the feed is active) or a
// transfer fee is on its way (GET /state activeClaimId), no quotes when the oracle is older than MM_MAX_ORACLE_AGE_SLOTS
// or the guardian API does not answer, a position cap (MM_MAX_POSITION units), and a loss limit (MM_MAX_LOSS_USDC from
// the equity at start): when it is reached the maker cancels everything and exits. Every stop cancels resting orders.
//
// Environment: MM_KEYPAIR (default data/market-maker.json under BALLMARK_DATA, created by `fund`), GUARDIAN_URL (default
// http://127.0.0.1:GUARDIAN_PORT), MM_SPREAD_BPS 100, MM_LEVELS 2, MM_LEVEL_STEP_BPS 50, MM_SIZE 20 (units per level),
// MM_MAX_POSITION 200 (units), MM_REQUOTE_BPS 25, MM_POLL_MS 5000, MM_MAX_ORACLE_AGE_SLOTS 600, MM_MAX_LOSS_USDC 1000,
// MM_QUOTE_DURING_ASSERTION 0. The deployment record and SOLANA_RPC_URL are those of the guardian.
import fs from "fs";
import path from "path";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { createMintToInstruction } from "@solana/spl-token";
import { Chain, loadAdminKeypair, loadKeypair } from "../src/chain.ts";
import { chainConfigOf, loadDeployment } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, DATA, E6, GUARDIAN, IS_LOCAL, RPC } from "../src/config.ts";
import { requirePrivateFile } from "../src/files.ts";
import { parseFeed } from "../src/oracle/programs.ts";
import { needsReplace, quotes, type QuoteConfig } from "../src/mm/quotes.ts";
import { errorText } from "../src/redact.ts";
import { usdcAccount, derivedAccounts } from "../src/sdk/accounts.ts";
import { cancelOrderIxs, createTradingAccountIxs, depositIxs, placeOrderIxs } from "../src/sdk/instructions.ts";
import { readUserSnapshot } from "../src/sdk/reads.ts";
import { createAssociatedTokenAccountIx } from "../src/sdk/token.ts";
import type { MarketState } from "../src/sdk/api-types.ts";

const env = (k: string, d: number) => { const v = process.env[k]; if (v === undefined || v === "") return d; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`${k} must be a non-negative number`); return n; };
const units = (n: number) => BigInt(Math.round(n * 1e6));
const cfgQ: QuoteConfig = {
  spreadBps: env("MM_SPREAD_BPS", 100), levels: Math.min(4, env("MM_LEVELS", 2)), levelStepBps: env("MM_LEVEL_STEP_BPS", 50),
  size: units(env("MM_SIZE", 20)), maxPosition: units(env("MM_MAX_POSITION", 200)), maxOracleAgeSlots: env("MM_MAX_ORACLE_AGE_SLOTS", 600),
  quoteDuringAssertion: process.env.MM_QUOTE_DURING_ASSERTION === "1",
};
const REQUOTE_BPS = env("MM_REQUOTE_BPS", 25), POLL_MS = env("MM_POLL_MS", 5_000), MAX_LOSS = units(env("MM_MAX_LOSS_USDC", 1_000));
const API = (process.env.GUARDIAN_URL ?? `http://127.0.0.1:${GUARDIAN.apiPort}`).replace(/\/$/, "");
const KEY = process.env.MM_KEYPAIR ?? path.join(DATA, "market-maker.json");

const d = loadDeployment(), cfg = chainConfigOf(d);
if (!d.oracle) throw new Error("this deployment has no on-chain oracle");
const log = (s: string) => console.log(`${new Date().toISOString()} [mm] ${s}`);
const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(4);

if (process.argv[2] === "fund") {
  const amount = units(Number(process.argv[3] ?? "5000"));
  if (!fs.existsSync(KEY)) { fs.mkdirSync(path.dirname(KEY), { recursive: true }); fs.writeFileSync(KEY, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" }); }
  requirePrivateFile(KEY, "market maker keypair", { fix: false });
  const mm = loadKeypair(KEY), admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), byAdmin = new Chain(RPC, admin), owner = mm.publicKey;
  // test collateral only: the admin key is the test token's mint authority, as for the faucet
  await byAdmin.send("market maker: SOL for fees + test USDC", [
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: owner, lamports: 0.1 * LAMPORTS_PER_SOL }),
    ...((await byAdmin.conn.getAccountInfo(usdcAccount(cfg, owner), "confirmed")) ? [] : [createAssociatedTokenAccountIx(admin.publicKey, owner, d.mint)]),
    createMintToInstruction(d.mint, usdcAccount(cfg, owner), admin.publicKey, amount),
  ]);
  const chain = new Chain(RPC, mm), a = await createTradingAccountIxs(chain.conn, cfg, owner);
  if (a.ixs.length) await chain.send("market maker: create portfolio and book", a.ixs, a.signers);
  await chain.send("market maker: DepositCollateral", depositIxs(cfg, owner, a, amount));
  log(`funded ${owner.toBase58()}: ${fmt(amount)} test USDC deposited; portfolio ${a.portfolio.toBase58()}, book ${a.book.toBase58()}`);
  process.exit(0);
}

requirePrivateFile(KEY, "market maker keypair", { fix: false });
const mm = loadKeypair(KEY), chain = new Chain(RPC, mm), owner = mm.publicKey;
chain.keepLog = false;
const accounts = await derivedAccounts(cfg, owner);
const snap = () => readUserSnapshot(chain.conn, cfg, owner, accounts);
const first = await snap();
if (!first.portfolio) throw new Error(`the market maker ${owner.toBase58()} has no portfolio; run "pnpm mm fund <test USDC>" first`);
const startEquity = first.portfolio.equity;
log(`maker ${owner.toBase58()} on ${d.player.name}: equity ${fmt(startEquity)} test USDC; spread ${cfgQ.spreadBps} bps, ${cfgQ.levels} levels of ${fmt(cfgQ.size)} units, cap ${fmt(cfgQ.maxPosition)} units, loss limit ${fmt(MAX_LOSS)}`);

let stopping = false, lastStop = "";
const cancelAll = async (why: string) => {
  if ((await snap()).orders.some((o) => o.marketId === cfg.marketId)) {
    await chain.send("market maker: CancelAll", cancelOrderIxs(cfg, owner, accounts, "all"));
    log(`cancelled all orders: ${why}`);
  }
};
async function guardianState(): Promise<MarketState | null> {
  try { const r = await fetch(`${API}/state`, { signal: AbortSignal.timeout(5_000) }); return r.ok ? ((await r.json()) as MarketState) : null; } catch { return null; }
}

async function round() {
  const [s, st, feed] = await Promise.all([snap(), guardianState(), chain.data(d.oracle!.feed).then(parseFeed)]);
  const p = s.portfolio!, equity = p.equity + (p.position?.pendingProfit ?? 0n);
  if (startEquity - equity >= MAX_LOSS) { await cancelAll(`loss limit reached (${fmt(startEquity - equity)} test USDC)`); stopping = true; return; }
  const position = p.position ? (p.position.side === "long" ? p.position.qty : -p.position.qty) : 0n;
  const r = st === null
    ? { quotes: [] as never[], stopped: "the guardian API does not answer" }
    : quotes({ phase: st.phase, mark: s.market.markPrice, band: s.market.band, oracleAgeSlots: Number(s.market.oracleAgeSlots), feedActive: feed.active,
        activeClaim: st.activeClaimId !== null, position, freeCollateral: p.withdrawable }, cfgQ);
  if (r.stopped !== null) {
    if (r.stopped !== lastStop) log(`not quoting: ${r.stopped}`);
    lastStop = r.stopped;
    return await cancelAll(r.stopped);
  }
  if (lastStop) log("quoting again");
  lastStop = "";
  const mine = new Map(s.orders.filter((o) => o.marketId === cfg.marketId).map((o) => [o.index, o]));
  const ixs = r.quotes.filter((q) => needsReplace(mine.get(q.index), q, REQUOTE_BPS)).flatMap((q) => placeOrderIxs(cfg, owner, accounts, q));
  // slots this round does not use any more (a side at its cap, less collateral)
  const used = new Set(r.quotes.map((q) => q.index));
  for (const i of mine.keys()) if (!used.has(i)) ixs.push(...cancelOrderIxs(cfg, owner, accounts, i));
  for (let at = 0; at < ixs.length; at += 4) await chain.send("market maker: quotes", ixs.slice(at, at + 4));
  if (ixs.length) log(`mark ${fmt(s.market.markPrice)}, position ${fmt(position)}: ${r.quotes.map((q) => `${q.side} ${fmt(q.qty)}@${fmt(q.price)}`).join(", ")}`);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { log(`${sig}: stopping`); stopping = true; });
while (!stopping) {
  await round().catch((e) => log(`round failed (retried): ${errorText(e)}`));
  for (let t = 0; t < POLL_MS && !stopping; t += 250) await new Promise((res) => setTimeout(res, 250));
}
for (let attempt = 1; attempt <= 3; attempt++) {
  try { await cancelAll("shutdown"); break; } catch (e) { log(`cancel on shutdown failed (attempt ${attempt}): ${errorText(e)}`); }
}
log("stopped");
process.exit(0);
