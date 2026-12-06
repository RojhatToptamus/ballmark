// Guardian restarts along the whole path of a transfer fee. The guardian runs as its own process (scripts/guardian.ts,
// exactly as in production) and is killed with SIGKILL at each point below, then started again with the same
// environment and data directory. No manual step happens between a kill and the next start.
//
//   1. an assertion in its challenge period (UNDER_REVIEW)
//   2. after somebody else settled and published the fee on the EVM side (the guardian must find the Wormhole sequence)
//   3. between the two Solana steps of a delivery: the signed message is posted to the Wormhole core, the feed's
//      Publish is not sent yet
//   4. in the middle of the walk, longer than the feed's freshness (150 slots), with a short that must be liquidated
//
// Restarts around a deficit reset are covered by `pnpm test:recovery`.
//
//   pnpm localnet               (terminal 1; with the Wormhole core loaded, see docs/ORACLE.md)
//   pnpm test:oracle-recovery   (terminal 2)   → results/oracle-recovery-localnet.md
//
// Local validator only: anvil forks Sepolia (tests/evm.ts) and the test guardian signs Wormhole messages. The
// guardian process reads them from a local server that answers like Wormholescan.
import fs from "fs";
import http from "http";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, GUARDIAN, IS_LOCAL, ORACLE, ROOT, RPC } from "../src/config.ts";
import { EvmOracle } from "../src/oracle/evm.ts";
import { deployTransferFeeOracle, SEPOLIA } from "../src/oracle/evm-deploy.ts";
import { TestGuardian } from "../src/oracle/test-guardian.ts";
import { parseFeed } from "../src/oracle/programs.ts";
import { parseVaa, postVaa, postedVaaAddress } from "../src/oracle/wormhole.ts";
import { Fork } from "./evm.ts";
import type { MarketState, TransferClaimView } from "../src/sdk/api-types.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, near, sleep, until, testOperator, apiCaller } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this run kills and restarts the guardian on a local validator with a forked EVM chain only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL);
const chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });

out(`# Guardian restarts along a transfer fee — ${CLUSTER} — ${new Date().toISOString()}\n`);
out("The guardian is a separate process (`scripts/guardian.ts`). Every restart below is SIGKILL, then a new process with the same environment and data directory. Price unit: 1.00 = 1 million EUR. The player is fictional.\n");

// ------------------------------------------------------------------ setup
out("## Setup");
const BOND = 1_000_000_000n, LIVENESS = 7_200;
const fork = await Fork.start();
const contract = await deployTransferFeeOracle(fork.wallet(0), { ...SEPOLIA, bond: BOND, livenessSeconds: LIVENESS, consistencyLevel: 200 });
const relayKey = fork.wallet(1).privateKey; // an anvil test key: it holds value on the local fork only
const evm = new EvmOracle(fork.rpc, contract.address, relayKey);
await fork.mint(evm.wallet.address, 10n * BOND);
const signer = new TestGuardian({ provider: fork.provider, wormhole: SEPOLIA.wormholeCore, fromBlock: contract.block });
await new TestGuardian().init(chain, ORACLE.wormholeProgram);
const d = await bootstrap(chain, { player: { name: "Restart Player", club: "Test FC (fictional)", position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {}, transferFeeOracle: evm.address });
const c = new Client(chain, d), o = d.oracle!;
const feedState = async () => parseFeed(await chain.data(o.feed));
out(`- market \`${d.market.toBase58()}\`, feed \`${o.feed.toBase58()}\`, TransferFeeOracle \`${evm.address}\` on a fork of Sepolia (challenge period ${LIVENESS} s)`);

// Wormholescan stand-in: the guardian process fetches signed messages here. While `withhold` is set it answers 404,
// as Wormholescan does before the guardians have signed.
let withhold = false;
const vaaPort = GUARDIAN.apiPort + 2;
const vaaServer = http.createServer(async (q, res) => {
  const m = /^\/api\/v1\/vaas\/(\d+)\/([0-9a-f]{64})\/(\d+)$/.exec(q.url ?? "");
  const vaa = m && !withhold ? await signer.fetch(Number(m[1]), Buffer.from(m[2], "hex"), BigInt(m[3])).catch(() => null) : null;
  res.writeHead(vaa ? 200 : 404, { "content-type": "application/json" });
  res.end(JSON.stringify(vaa ? { data: { vaa: vaa.toString("base64") } } : { message: "not found" }));
}).listen(vaaPort, "127.0.0.1");

// The guardian process: the production entry point with the relay configured from the environment.
const OPERATOR = testOperator();
const API = `http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`;
const logFile = path.join(ROOT, "results", "oracle-recovery-guardian.log");
fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.writeFileSync(logFile, "");
const env = { ...process.env, BALLMARK_DATA: DATA, SOLANA_RPC_URL: RPC, PUBLIC_RPC_URL: RPC, ADMIN_USER: OPERATOR.username, ADMIN_PASSWORD: OPERATOR.password, ADMIN_PASSWORD_HASH: undefined, EVM_RPC_URL: fork.rpc, EVM_PRIVATE_KEY: relayKey,
  TRANSFER_FEE_ORACLE: evm.address, EVM_FROM_BLOCK: String(contract.block), EVM_POLL_MS: "1000", EVM_CONFIRMATIONS: "0", WORMHOLESCAN_API: `http://127.0.0.1:${vaaPort}`,
  DEMO_FEE_COOLDOWN_SECONDS: "0" }; // section 5 follows a fixing at once
let proc: ChildProcess | null = null, starts = 0;
async function startGuardian() {
  starts++;
  fs.appendFileSync(logFile, `\n===== guardian process ${starts} =====\n`);
  const log = fs.openSync(logFile, "a");
  proc = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "scripts", "guardian.ts")], { cwd: ROOT, env, stdio: ["ignore", log, log] });
  process.on("exit", () => proc?.kill("SIGKILL"));
  await until("the guardian API answers", async () => (await fetch(`${API}/health`).then((x) => x.ok, () => false)), 60_000);
}
async function kill(why: string) {
  const p = proc!, exited = new Promise((res) => p.once("exit", res));
  p.kill("SIGKILL"); await exited; proc = null;
  out(`\n> SIGKILL: ${why}\n`);
}
const call = apiCaller(API, OPERATOR);
const claims = async () => (await call("GET", "/fixings")).body as TransferClaimView[];
const claimById = async (id: string) => (await call("GET", `/fixings/${id}`)).body as TransferClaimView;
const state = async () => (await call("GET", "/state")).body as MarketState;
const lockFile = path.join(DATA, `guardian-${d.market.toBase58()}.lock`);

await startGuardian();
const WALLET = Q(5000);
const mkUser = async (name: string, deposit: number) => { const u = await c.createUser(name, WALLET); await c.deposit(u, Q(deposit)); return u; };
const alice = await mkUser("alice", 2000), bob = await mkUser("bob", 3000), carol = await mkUser("carol", 505);
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
const opening = await call("POST", "/admin/open", {}, true);
await c.take(alice, bob, { side: "buy", qty: Q(200) });
await c.cancelAll(alice);
await c.placeOrder(carol, { index: 0, side: "ask", price: Q(5), qty: Q(100) });
await c.take(alice, carol, { side: "buy", qty: Q(100) });
let mk = await c.market();
check(opening.status === 200 && mk.markPrice === Q(5) && (await c.view(alice.portfolio)).qty === Q(300) && (await c.view(carol.portfolio)).qty === Q(100),
  `market opened at ${usd(mk.markPrice)} by the guardian process; alice long 300, bob short 200, carol short 100 (carol holds only 505 USDC)`);

// ------------------------------------------------------------------ 1. restart during the challenge period
out("\n## 1. Restart while an assertion is in its challenge period");
const F = 10_000_000n;
const fixture = fs.readFileSync(path.join(ROOT, "fixtures", "sample-disclosure.txt"));
const proposal = await call("POST", "/fixings", { player: "Restart Player", feeEur: F.toString(), source: "TEST (fictional disclosure)", proposer: "test", documentBase64: fixture.toString("base64"), documentContentType: "text/plain; charset=utf-8" });
const id = (proposal.body as TransferClaimView).id;
// a second assertion, made on the contract directly while the guardian runs: the guardian discovers it from events.
// It is older than the guardian's own assertion, so the feed will refuse it once the newer fee is in force.
const other = new EvmOracle(fork.rpc, evm.address, fork.wallet(2).privateKey);
await fork.mint(other.wallet.address, BOND);
const direct = await other.assert(d.market, 8_000_000n, "Restart Player", "https://example.org/direct-assertion");
await until("the guardian discovers the direct assertion", async () => (await claims()).some((x) => x.uma?.assertionId === direct.assertionId));
await fork.advance(5);
const reviewed = (await call("POST", `/fixings/${id}/review`, {}, true)).body as TransferClaimView;
const assertionId = reviewed.uma?.assertionId ?? "";
check(reviewed.status === "UNDER_REVIEW" && (await evm.assertion(assertionId))?.resolved === false && (await claims()).length === 2,
  `two assertions wait in their challenge period: the guardian's (${assertionId.slice(0, 18)}…, EUR ${F.toLocaleString("en-US")}) and one made on the contract directly (EUR 8,000,000)`);
await kill("guardian process 1, both assertions unresolved");
check(fs.existsSync(lockFile), "the killed process left its lock file behind");
await startGuardian();
await sleep(5_000);
let list = await claims();
check(list.length === 2 && list.every((x) => x.status === "UNDER_REVIEW") && (await claimById(id)).uma?.assertionId === assertionId && (await state()).phase === "OPEN",
  `guardian process 2 started without a manual step (stale lock replaced): the same 2 claims, both UNDER_REVIEW, no new assertion; phase ${(await state()).phase}`);

// ------------------------------------------------------------------ 2. settled and published by somebody else while the guardian is down
out("\n## 2. Restart after somebody else settled and published on the EVM side");
await kill("guardian process 2, before the challenge period ends");
withhold = true;
await fork.advance(LIVENESS + 1);
const outsider = new EvmOracle(fork.rpc, evm.address, fork.wallet(3).privateKey);
const settled = await outsider.settle(assertionId), seq = await outsider.publish(assertionId);
// the direct assertion's challenge period ended as well: the guardian settles it; its fee is older and lower
check(settled && seq !== null && (await evm.assertion(assertionId))?.published === true,
  `while no guardian runs, an outsider settles the assertion on UMA and publishes the fee to Wormhole (sequence ${seq}); the guardian has no record of either`);
await startGuardian();
await until("guardian 3 finds the published sequence", async () => (await claimById(id)).uma?.wormholeSequence === String(seq), 120_000);
let cl = await claimById(id);
let feed = await feedState();
check(cl.status === "APPROVED" && !cl.uma!.delivered && feed.fixings === 0n,
  `guardian process 3 marked the claim APPROVED and found Wormhole sequence ${cl.uma!.wormholeSequence} from the contract's event (it did not publish again); the signed message is not available yet, so nothing reached Solana`);

// ------------------------------------------------------------------ 3. between posting the message and Publish
out("\n## 3. Restart between the Wormhole post and FixingFeed.Publish");
await kill("guardian process 3, the claim is APPROVED and not delivered");
// What a crash inside the delivery leaves behind: the signed message is verified and stored by the Wormhole core,
// the feed's Publish was never sent. The test sends the first step itself.
const vaa = (await signer.fetch(o.emitterChain, evm.emitter, seq!))!;
const posted = await postVaa(chain, o.wormhole, vaa);
feed = await feedState();
check(posted.equals(postedVaaAddress(o.wormhole, parseVaa(vaa).hash)) && (await chain.conn.getAccountInfo(posted, "confirmed")) !== null && feed.fixings === 0n && !feed.active,
  `the signed message is posted to the Wormhole core (\`${posted.toBase58()}\`); the feed holds no fee and the market is open`);
withhold = false;
const slotsBefore = await chain.slot();
await startGuardian();
await until("guardian 4 delivers the fee", async () => (await feedState()).active, 120_000);
feed = await feedState();
cl = await claimById(id);
check(feed.price === F && feed.assertionId === assertionId && feed.fixings === 1n,
  `guardian process 4 reused the posted message and sent only Publish: the feed holds ${usd(feed.price)} for assertion ${assertionId.slice(0, 18)}… (fixings: ${feed.fixings})`);
await until("the walk starts", async () => (await c.market()).maxOi === 1n && (await claimById(id)).status === "CARRYING", 60_000);
check((await state()).phase === "FIXING_CARRYING", `the walk started from slot ${slotsBefore}: the market is closed to new positions, phase FIXING_CARRYING`);

// ------------------------------------------------------------------ 4. in the middle of the walk
out("\n## 4. Restart in the middle of the walk");
await until("a few walk steps", async () => (await c.market()).markPrice >= Q(5.6), 120_000);
await kill("guardian process 4, in the middle of the walk");
// the claims file the killed process left (its API is gone)
const onDisk = JSON.parse(fs.readFileSync(path.join(DATA, `transfer-claims.${CLUSTER}.${d.market.toBase58()}.json`), "utf8")) as { id: string; status: string; execution?: { steps?: number } }[];
const midMark = (await c.market()).markPrice, midSteps = onDisk.find((x) => x.id === id)?.execution?.steps ?? 0;
const vcMid = await c.view(carol.portfolio);
check(midMark > Q(5) && midMark < F && vcMid.side === "short" && onDisk.find((x) => x.id === id)?.status === "CARRYING",
  `the walk stopped at ${usd(midMark)} after ${midSteps} steps; carol is still short ${usd(vcMid.qty)}`);
// longer than the feed's freshness: the fixing must not end at the wrong price when the guardian comes back
const staleAt = (await feedState()).publishSlot + 160n;
await until("the feed goes stale", async () => (await chain.slot()) > staleAt, 180_000);
mk = await c.market();
const blocked = await chain.simulate(await c.bilateralIxs(alice, bob, 0, Q(1)));
feed = await feedState();
check(feed.active && mk.markPrice === midMark && mk.maxOi === 1n && blocked === 114,
  `${Number((await chain.slot()) - feed.publishSlot)} slots after the last touch: the feed still marks the fixing as active, the mark stays at ${usd(mk.markPrice)}, and the core rejects a new position (${blocked})`);
await startGuardian();
await until("the fixing ends", async () => (await claimById(id)).status === "DONE" && !(await feedState()).active, 600_000);
mk = await c.market();
cl = await claimById(id);
const vc = await c.view(carol.portfolio), va = await c.view(alice.portfolio), vb = await c.view(bob.portfolio);
check(mk.markPrice >= F && mk.markPrice - F < F / 1000n && near(mk.maxOi, (GUARDIAN.oiCapUsd * E6) / mk.markPrice, Q(2.5)) && (await state()).phase === "OPEN",
  `guardian process 5 continued the walk from ${usd(midMark)} to ${usd(F)}; the fixing ended (Touch), the cap is restored (${usd(mk.maxOi)} units), phase OPEN`);
check((cl.execution?.steps ?? 0) > midSteps && cl.execution?.fromMark === "5000000",
  `the claim's record continued across the restart: ${cl.execution?.steps} steps in all, from ${usd(BigInt(cl.execution?.fromMark ?? "0"))}`);
check(vc.side === "flat" && vb.side === "short" && va.side === "long",
  `the keeper of guardian process 5 liquidated carol on the way; bob (short ${usd(vb.qty)}) and alice (long ${usd(va.qty)}) stayed open: positions were re-priced, not closed`);
const cons = await c.conservation();
check(cons.ok && !L.deficitMode(await chain.data(d.market)), `vault balanced after the restarts: ${usd(cons.vault)} = capital ${usd(cons.capital)} + pool ${usd(cons.residual)} + protocol ${usd(cons.surplus)}`);
list = await claims();
const directClaim = list.find((x) => x.uma?.assertionId === direct.assertionId);
check(list.length === 2 && directClaim?.status === "REJECTED",
  `the direct assertion (EUR 8,000,000, asserted before the fee in force) was settled true and then refused by the feed as older: ${directClaim?.status} with "${directClaim?.history.at(-1)?.note}"`);
// a trade at the new price works with the guardian that came back
// (alice sells 5 of her long into bob's bid: both reduce, so neither needs more collateral at the new price)
mk = await c.market();
await c.placeOrder(bob, { index: 0, side: "bid", price: mk.markPrice, qty: Q(5) });
const cont = await chain.simulate(await c.takeIxs(alice, bob, { side: "sell", qty: Q(5), limitPrice: mk.markPrice }));
check(cont === null, `a trade at the new price ${usd(mk.markPrice)} is accepted: ${cont === null ? "yes" : `no (${cont})`}`);

// ------------------------------------------------------------------ 5. a self-service claim across a restart
out("\n## 5. Restart during a self-service claim (demo market)");
const on = await call("POST", "/admin/demo-transfers", { enabled: true }, true);
check(on.status === 200 && on.body.active === true && on.body.usage.submissions24h === 0, "the operator turned self-service transfer fees on (the player is fictional)");
const F2 = 12_000_000n, proposeAs = (fee: bigint) => call("POST", "/fixings", { player: "Restart Player", feeEur: fee.toString(), source: "TEST (fictional disclosure)", proposer: "visitor",
  documentBase64: fixture.toString("base64"), documentContentType: "text/plain; charset=utf-8" });
const self = await proposeAs(F2), selfId = (self.body as TransferClaimView).id;
const selfClaim = await claimById(selfId), usage1 = (await call("GET", "/admin/demo-transfers", undefined, true)).body;
check(self.status === 201 && selfClaim.status === "UNDER_REVIEW" && selfClaim.selfService === true && usage1.usage.submissions24h === 1 && usage1.usage.openBonds === 1 && BigInt(usage1.usage.weiSpent24h) > 0n,
  `a visitor's proposal (no operator session) went to UMA at once: ${selfClaim.status}, self-service; usage 1 submission, 1 bond, ${Number(BigInt(usage1.usage.weiSpent24h)) / 1e18} ETH of measured fees`);
const second = await proposeAs(11_000_000n);
check(second.status === 409 && /on its way/.test(second.body.error), `a second self-service fee is refused while the first is on its way: ${second.body.error}`);
await kill("guardian process 5, a self-service claim in its challenge period");
await startGuardian();
await sleep(5_000);
const usage2 = (await call("GET", "/admin/demo-transfers", undefined, true)).body;
check(usage2.enabled === true && (await claimById(selfId)).status === "UNDER_REVIEW" && (await claimById(selfId)).uma?.assertionId === selfClaim.uma?.assertionId &&
  usage2.usage.submissions24h === 1 && usage2.usage.openBonds === 1 && usage2.usage.weiSpent24h === usage1.usage.weiSpent24h && (await claims()).length === 3,
  "guardian process 6: the switch is still on (stored), the same self-service claim waits on UMA, no second assertion, the usage is unchanged");
await fork.advance(LIVENESS + 1);
await until("the self-service fee is carried out", async () => (await claimById(selfId)).status === "DONE", 600_000);
mk = await c.market();
const usage3 = (await call("GET", "/admin/demo-transfers", undefined, true)).body;
check(mk.markPrice >= F2 && mk.markPrice - F2 < F2 / 1000n && usage3.usage.openBonds === 0 && BigInt(usage3.usage.weiSpent24h) > BigInt(usage1.usage.weiSpent24h) && (await state()).phase === "OPEN",
  `guardian process 6 settled, published, delivered and walked the self-service fee: mark ${usd(mk.markPrice)}, phase OPEN; the bond is back (0 posted); measured fees now ${Number(BigInt(usage3.usage.weiSpent24h)) / 1e18} ETH`);

await kill("end of the run");
vaaServer.close(); fork.stop();
out(`\nGuardian processes started: ${starts}. Their output is in \`results/oracle-recovery-guardian.log\`.`);
r.finish(`oracle-recovery-${CLUSTER}.md`);
