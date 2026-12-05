// Graceful stop of the guardian service. The guardian runs as its own process (scripts/guardian.ts, exactly as under
// systemd) and gets SIGTERM at the points below. A graceful stop refuses new API requests, lets the running tick and
// the running requests finish, and exits; after GUARDIAN_STOP_TIMEOUT_MS it exits anyway. Each stop is followed by a
// start with the same environment and data directory, without a manual step.
//
//   1. SIGTERM while POST /admin/open runs: the opening completes and is answered before the exit
//   2. SIGTERM while idle: a quick exit, the lock file is gone
//   3. SIGTERM while a request runs longer than the stop timeout: the process exits at the timeout; the next start is clean
//   4. SIGTERM while a request runs shorter than the stop timeout: the request completes, its result is kept
//   5. A second SIGTERM during a stop: the process exits at once
//
//   pnpm localnet                (terminal 1)
//   pnpm test:guardian-shutdown  (terminal 2)   → results/guardian-shutdown-localnet.md
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, GUARDIAN, IS_LOCAL, ROOT, RPC } from "../src/config.ts";
import type { MarketEvent, MarketState, Page, TransferClaimView } from "../src/sdk/api-types.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, Q, sleep, until } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this run stops and starts the guardian on a local validator only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });

out(`# Graceful stop of the guardian — ${CLUSTER} — ${new Date().toISOString()}\n`);
out("The guardian is a separate process (`scripts/guardian.ts`). Every stop below is SIGTERM, as from systemd, then a new process with the same environment and data directory.\n");

out("## Setup");
const d = await bootstrap(chain, { player: { name: "Shutdown Player", club: "Test FC (fictional)", position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {} });
const c = new Client(chain, d);
const lockFile = path.join(DATA, `guardian-${d.market.toBase58()}.lock`);

// A document server for proposals (POST /fixings): it answers after `docDelayMs`, so a request can be held open.
let docDelayMs = 0;
const docPort = GUARDIAN.apiPort + 1;
const docServer = http.createServer((_q, res) => {
  const t = setTimeout(() => { res.writeHead(200, { "content-type": "text/plain" }); res.end("Fictional transfer disclosure for a shutdown test.\n"); }, docDelayMs);
  res.on("close", () => clearTimeout(t));
}).listen(docPort, "127.0.0.1");

const ADMIN_TOKEN = crypto.randomBytes(24).toString("hex");
const API = `http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`;
const logFile = path.join(ROOT, "results", "guardian-shutdown-guardian.log");
fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.writeFileSync(logFile, "");
const baseEnv = { ...process.env, BALLMARK_DATA: DATA, SOLANA_RPC_URL: RPC, PUBLIC_RPC_URL: RPC, ADMIN_TOKEN, EVM_RPC_URL: "", EVM_PRIVATE_KEY: "", TRANSFER_FEE_ORACLE: "" };
let proc: ChildProcess | null = null, starts = 0, logStart = 0;
process.on("exit", () => proc?.kill("SIGKILL"));

async function startGuardian(stopTimeoutMs = 20_000) {
  starts++;
  fs.appendFileSync(logFile, `\n===== guardian process ${starts} (GUARDIAN_STOP_TIMEOUT_MS=${stopTimeoutMs}) =====\n`);
  logStart = fs.statSync(logFile).size;
  const log = fs.openSync(logFile, "a");
  proc = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "scripts", "guardian.ts")], { cwd: ROOT, env: { ...baseEnv, GUARDIAN_STOP_TIMEOUT_MS: String(stopTimeoutMs) }, stdio: ["ignore", log, log] });
  await until("the guardian is healthy", async () => (await fetch(`${API}/health`).then((x) => x.json(), () => null) as { ok?: boolean } | null)?.ok === true, 90_000);
}
/** SIGTERM; resolves with the exit code or signal and the time to exit. */
function term(): { exited: Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>; again: () => void } {
  const p = proc!, t0 = Date.now();
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>((res) => p.once("exit", (code, signal) => { proc = null; res({ code, signal, ms: Date.now() - t0 }); }));
  p.kill("SIGTERM");
  return { exited, again: () => p.kill("SIGTERM") };
}
const logSince = () => fs.readFileSync(logFile, "utf8").slice(logStart);
const call = async (method: string, p: string, body?: unknown, adminAuth = false) => {
  const res = await fetch(API + p, { method, headers: { "content-type": "application/json", ...(adminAuth ? { "x-admin-token": ADMIN_TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() as any };
};
const state = async () => (await call("GET", "/state")).body as MarketState;
const claims = async () => (await call("GET", "/fixings")).body as TransferClaimView[];
const events = async () => ((await call("GET", "/events?limit=500")).body as Page<MarketEvent>).items;
/** A request sent during a stop must not be served: the connection is refused or the answer is 503. */
const refused = async () => fetch(`${API}/state`).then((x) => x.status === 503, () => true);
const proposal = (n: number) => ({ player: "Shutdown Player", feeEur: String(10_000_000 + n), source: "TEST (fictional disclosure)", proposer: "test", documentUrl: `http://127.0.0.1:${docPort}/doc-${n}.txt` });

const WALLET = Q(5000);
const alice = await c.createUser("alice", WALLET), bob = await c.createUser("bob", WALLET);
await c.deposit(alice, Q(2000)); await c.deposit(bob, Q(2000));
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await startGuardian();
check((await state()).phase === "PRE_OPENING" && fs.existsSync(lockFile), `market \`${d.market.toBase58()}\` before its opening, crossing orders in the book; guardian process 1 runs and holds the lock`);

// ------------------------------------------------------------------ 1
out("\n## 1. SIGTERM while the opening runs");
const opening = call("POST", "/admin/open", {}, true).catch((e: Error) => ({ status: 0, body: { error: e.message } }));
await sleep(300);
const stop1 = term();
await sleep(100);
const refusedDuringStop = await refused();
const [open1, exit1] = await Promise.all([opening, stop1.exited]);
check(open1.status === 200 && (open1.body as MarketState).phase === "OPEN", `the opening request was answered before the exit: HTTP ${open1.status}, phase ${(open1.body as MarketState).phase ?? open1.body.error}`);
check(refusedDuringStop, "a request sent during the stop was refused (connection refused or HTTP 503)");
check(exit1.code === 0 && /stopped cleanly/.test(logSince()), `guardian process 1 exited with code ${exit1.code} after ${exit1.ms} ms and logged a clean stop`);
check(!fs.existsSync(lockFile), "the lock file is gone");
await startGuardian();
const s1 = await state(), ev1 = await events();
check(s1.phase === "OPEN" && (await c.market()).maxOi > 1n, `guardian process 2 started without a manual step: phase ${s1.phase}, open-interest cap raised`);
check(ev1.filter((e) => e.type === "market_opened").length === 1 && !ev1.some((e) => /verified transfer fee/.test(e.message)),
  "one market_opened event and no event that mistakes the opening for a transfer fee");

// ------------------------------------------------------------------ 2
out("\n## 2. SIGTERM while idle");
const exit2 = await term().exited;
check(exit2.code === 0 && exit2.ms < 5_000 && !fs.existsSync(lockFile), `guardian process 2 exited with code ${exit2.code} after ${exit2.ms} ms; the lock file is gone`);

// ------------------------------------------------------------------ 3
out("\n## 3. SIGTERM while a request runs longer than the stop timeout");
await startGuardian(3_000);
docDelayMs = 30_000;
const slow = call("POST", "/fixings", proposal(3)).catch(() => ({ status: 0, body: {} }));
await sleep(500);
const exit3 = await term().exited;
const slowResult = await slow;
check(exit3.code === 0 && exit3.ms >= 2_500 && exit3.ms < 8_000 && /stop timeout/.test(logSince()),
  `guardian process 3 (stop timeout 3,000 ms) exited with code ${exit3.code} after ${exit3.ms} ms and logged the timeout`);
check(slowResult.status !== 201 && !fs.existsSync(lockFile), `the held request was cut off (status ${slowResult.status || "no answer"}); the lock file is gone`);
docDelayMs = 0;
await startGuardian();
check((await state()).phase === "OPEN" && (await claims()).length === 0, "guardian process 4 started without a manual step: phase OPEN, no half-stored proposal");

// ------------------------------------------------------------------ 4
out("\n## 4. SIGTERM while a request runs shorter than the stop timeout");
docDelayMs = 2_000;
const held = call("POST", "/fixings", proposal(4));
await sleep(300);
const exit4p = term().exited;
const [heldResult, exit4] = await Promise.all([held, exit4p]);
check(heldResult.status === 201 && exit4.code === 0 && exit4.ms >= 1_500 && /stopped cleanly/.test(logSince()),
  `the proposal request completed (HTTP ${heldResult.status}) before guardian process 4 exited (code ${exit4.code}, after ${exit4.ms} ms)`);
docDelayMs = 0;
await startGuardian();
const kept = await claims();
check(kept.length === 1 && kept[0].status === "PROPOSED" && kept[0].feeEur === "10000004", "guardian process 5 has the proposal from the request that finished during the stop");

// ------------------------------------------------------------------ 5
out("\n## 5. A second SIGTERM during a stop");
docDelayMs = 30_000;
const stuck = call("POST", "/fixings", proposal(5)).catch(() => ({ status: 0, body: {} }));
await sleep(500);
const stop5 = term();
await sleep(1_000);
const t5 = Date.now();
stop5.again();
const exit5 = await stop5.exited;
await stuck;
check(exit5.code === 143 && Date.now() - t5 < 2_000 && !fs.existsSync(lockFile), `the second SIGTERM ended guardian process 5 at once (code ${exit5.code}, ${Date.now() - t5} ms after it); the lock file is gone`);
docDelayMs = 0;
await startGuardian();
const s5 = await state();
check(s5.phase === "OPEN" && (await claims()).length === 1, `guardian process 6 started without a manual step: phase ${s5.phase}, still one proposal`);
await term().exited;

out(`\nGuardian processes started: ${starts}. Their output is in \`results/guardian-shutdown-guardian.log\`.`);
docServer.close();
r.finish(`guardian-shutdown-${CLUSTER}.md`);
