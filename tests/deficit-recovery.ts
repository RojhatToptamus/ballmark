// Guardian-driven deficit recovery on a local validator, in the case that tests/e2e-deficit.ts does not reach: both
// sides still hold positions when the reset starts, so the guardian must use ForceClosePair. The deficit interrupts
// an approved transfer fixing, orders from before the reset keep resting, and the guardian is restarted twice.
// Checked: the market reopens closed (maxOi = 1) and stays closed until a new opening auction; the interrupted
// fixing finishes on the closed market; the opening is refused while it is unfinished; old orders cannot open
// positions while the market is closed (apart from one 0.000001-unit position, which maxOi = 1 still allows); the
// keeper settles losses and liquidates the bankrupt short before it releases profit, so the haircut is pro rata; it
// does so also when a position stayed unsettled over two mark moves in opposite directions.
//
//   pnpm localnet          (terminal 1)
//   pnpm test:recovery     (terminal 2)   → results/deficit-recovery-<cluster>.md
//
// EXIT_WINDOW_SLOTS=20 (set by the package script) keeps the wind-down wait short.
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client, type User } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, IS_LOCAL, ROOT, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle } from "../src/guardian/transfer-oracle.ts";
import { deliverTestFee } from "../src/oracle/test-guardian.ts";
import * as O from "../src/oracle/programs.ts";
import { RequestError } from "../src/guardian/request-error.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { TxFailure } from "../src/sdk/errors.ts";
import { Report, usd, Q, until, fixingDone } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this run pauses and restarts the guardian on purpose; it runs on localnet only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
out(`# Guardian-driven deficit recovery — ${CLUSTER} — ${new Date().toISOString()}\n`);
const d = await bootstrap(chain, { player: { name: "Recovery Player", club: null, position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {} });
const c = new Client(chain, d);
let oracle = new UmaTransferOracle(DATA, d.market), g = new Guardian(chain, d, admin, oracle, DATA, () => {});
g.start();
/** Pause the guardian and let a tick that is already running finish. */
async function pause() { g.paused = true; await g.idle(); }
/** Stop the guardian like a process exit, then create a new one on the same data directory. */
function restart(start = true) {
  g.stop(); g.store.close();
  oracle = new UmaTransferOracle(DATA, d.market);
  g = new Guardian(chain, d, admin, oracle, DATA, () => {});
  if (start) g.start();
}
const codeOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { if (e instanceof TxFailure) return e.code ?? e.runtimeError ?? e.kind; throw e; } };
const events = () => g.store.events({ limit: 500 }).items.reverse();
/** The keeper's transactions since log entry `from`, in the order they confirmed, named by the portfolios they touch
 *  (read from each transaction's accounts, not from its label). A batched refresh names every portfolio it holds. */
async function keeperSends(from: number, users: User[]) {
  const out: string[] = [];
  for (const x of chain.log.slice(from).filter((x) => x.label.startsWith("keeper: "))) {
    const tx = await chain.conn.getTransaction(x.sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!tx) throw new Error(`transaction ${x.sig} (${x.label}) not found`);
    const keys = tx.transaction.message.getAccountKeys().staticAccountKeys.map((k) => k.toBase58());
    const touched = users.filter((u) => keys.includes(u.portfolio.toBase58()));
    for (const who of touched.length ? touched : [undefined]) out.push(`${x.label.includes("Liquidate") ? "Liquidate" : "RefreshLeg"} ${who?.name ?? "?"}`);
  }
  return out;
}

const WALLET = Q(5000);
const mk = async (n: string, dep: number) => { const u = await c.createUser(n, WALLET); await c.deposit(u, Q(dep)); return u; };
const alice = await mk("alice", 2000), carol = await mk("carol", 2000), bob = await mk("bob", 505), dan = await mk("dan", 3000);
const erin = await mk("erin", 1000), frank = await mk("frank", 2000), gina = await mk("gina", 2000), hank = await mk("hank", 2000), ivan = await mk("ivan", 2000);
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(carol, { index: 0, side: "bid", price: Q(5.1), qty: Q(50), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(dan, { index: 0, side: "ask", price: Q(4.9), qty: Q(50), flags: LM.FLAG.PRICE_IMPROVE });
await g.open();
await c.take(alice, bob, { side: "buy", qty: Q(100) }); await c.take(carol, dan, { side: "buy", qty: Q(50) });
for (const u of [alice, carol, bob, dan]) await c.cancelAll(u);
// orders that rest through the whole recovery
await c.placeOrder(erin, { index: 0, side: "bid", price: Q(5.2), qty: Q(10), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(erin, { index: 1, side: "ask", price: Q(6), qty: Q(10), flags: LM.FLAG.PRICE_IMPROVE });
const M0 = (await c.market()).markPrice; // bob's collateral caps his ask, so the auction can clear below 5.00
out(`Start, mark ${usd(M0)}: alice long 100, carol long 50; bob short 100 with minimum collateral (505), dan short 50 with 3,000. erin rests a bid at 5.20 and an ask at 6.00, both with PRICE_IMPROVE.\n`);

// ------------------------------------------------------------------ the deficit interrupts a fixing
out("## 1. A late liquidation during a transfer fixing\n");
g.keeperEnabled = false;
const F = Q(12);
await deliverTestFee(chain, d, 12_000_000n); // a verified transfer fee reaches the market's feed
await until("the carry passes 10.30, where bob is bankrupt", async () => (await c.market()).markPrice >= Q(10.3), 600_000);
await pause();
let m = await c.market();
const markAtDeficit = m.markPrice;
check(g.state.fixing !== undefined && m.markPrice < F, `the guardian is paused mid-carry at ${usd(m.markPrice)}: the fixing to ${usd(F)} is in progress`);
g.keeperEnabled = true;
const keeperFrom = chain.log.length;
await g.keeper(true);
m = await c.market();
const steps = await keeperSends(keeperFrom, [alice, carol, bob, dan]);
const liqBob = steps.indexOf("Liquidate bob");
check(liqBob >= 0 && steps.indexOf("RefreshLeg dan") >= 0 && steps.indexOf("RefreshLeg dan") < liqBob && ["alice", "carol"].every((n) => steps.indexOf(`RefreshLeg ${n}`) > liqBob),
  `the keeper settled dan's loss, then liquidated bob (bankrupt, his refresh fails), and only then refreshed the longs: ${steps.join(" → ")}`);
check(L.deficitMode(await chain.data(d.market)) && m.oiLong > 0n && m.oiShort > 0n,
  `bob's late liquidation put the market into deficit mode; both sides still hold positions (long ${usd(m.oiLong)}, short ${usd(m.oiShort)})`);

// ------------------------------------------------------------------ wind-down with a restart
out("\n## 2. Wind-down, ForceClosePair and Reopen, with a restart\n");
g.paused = false;
await until("the guardian starts the wind-down", async () => events().some((e) => e.type === "deficit" && e.stage === "started"), 120_000);
await pause();
const logStart = chain.log.length;
restart();
check(g.state.deficitReset !== undefined && g.state.opened && (await c.market()).status === L.STATUS.WINDDOWN,
  "restart 1, right after StartWindDown: the new guardian reads the reset in progress from its store");
await until("the new guardian finishes the reset", async () => { const x = await c.market(); return x.status === L.STATUS.ACTIVE && g.state.afterReset === true && !g.state.deficitReset; }, 600_000);
await pause();
const labels = chain.log.slice(logStart).map((x) => x.label);
const fcp = labels.filter((l) => l.includes("ForceClosePair")).length;
check(fcp > 0 && labels.some((l) => l.includes("SetMaxOi 1 + Reopen")), `the restarted guardian closed the remaining pairs itself (${fcp} ForceClosePair) and reopened with maxOi = 1 and Reopen in one transaction`);
m = await c.market();
check(m.status === L.STATUS.ACTIVE && m.oiLong === 0n && m.oiShort === 0n && m.maxOi === 1n && !L.deficitMode(await chain.data(d.market)) && m.markPrice >= markAtDeficit && m.markPrice < F,
  `after Reopen the market is Active, empty and closed: maxOi ${m.maxOi}, mark ${usd(m.markPrice)} (closed at ${usd(markAtDeficit)}; the closed carry may have taken one step)`);
check(!g.state.opened && g.phase(m, false) === "FIXING_CARRYING", "the guardian treats it as not opened; GET /state shows FIXING_CARRYING while the interrupted fixing finishes");
const vd = await c.view(dan.portfolio);
const danLiquidated = events().some((e) => e.type === "liquidation" && e.portfolio === dan.portfolio.toBase58());
check(vd.side === "flat" && !danLiquidated, "dan's solvent short was closed by ForceClosePair: flat, and no liquidation event for it");

out("\n## 3. The closed market before the new opening\n");
// crossing orders of two other owners, so that only the unfinished fixing can refuse the opening
await c.placeOrder(gina, { index: 0, side: "bid", price: Q(12.2), qty: Q(20), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(ivan, { index: 0, side: "ask", price: Q(11.8), qty: Q(20), flags: LM.FLAG.PRICE_IMPROVE });
let refused = "";
try { await g.open(); } catch (e) { if (e instanceof RequestError) refused = `${e.status}: ${e.message}`; else throw e; }
check(refused.startsWith("409") && refused.includes("a transfer fixing is in progress"), `with crossing orders resting, the opening is refused while the interrupted fixing is unfinished (${refused})`);
const book = LM.parseBook(await chain.data(erin.book)).orders;
check(book.length === 2, "erin's two orders from before the reset are still resting");
const old1 = await chain.simulate(await c.takeIxs(frank, erin, { side: "sell", qty: Q(10) }));
const old2 = await chain.simulate(await c.takeIxs(frank, erin, { side: "buy", qty: Q(10) }));
check(old1 === 301, `erin's bid cannot fill at its old price of 5.20, outside the band around ${usd(m.markPrice)} (${old1} noMatchingOrder)`);
check(old2 === 114, `erin's ask would fill at the mark, a better price than its limit of 6.00 (PRICE_IMPROVE), but the closed market rejects the new position (${old2} oiLimitExceeded)`);
await c.placeOrder(hank, { index: 0, side: "ask", price: m.markPrice, qty: Q(10), flags: LM.FLAG.PRICE_IMPROVE });
const inBand = await chain.simulate(await c.takeIxs(frank, hank, { side: "buy", qty: Q(10), limitPrice: m.markPrice }));
check(inBand === 114, `an order at the mark cannot open a position either (${inBand} oiLimitExceeded)`);
const dust = await codeOf(c.take(frank, hank, { side: "buy", qty: 1n, limitPrice: m.markPrice }));
check(dust === null && (await c.market()).oiLong === 1n, "maxOi = 1 is not a complete halt: a position of 0.000001 units still opens on the empty market");

out("\n## 4. The interrupted fixing finishes on the closed market\n");
g.paused = false;
await until("the fixing is done", fixingDone(g, c, F), 300_000);
m = await c.market();
check(m.markPrice === F && m.maxOi === 1n && !g.state.opened && g.phase(m, false) === "PRE_OPENING", `the mark reached ${usd(F)}; the cap stays 1 and the market stays closed (phase PRE_OPENING)`);
check(events().some((e) => e.type === "guardian" && e.message.includes("transfer fixing finished at")), "a market event says the fixing finished on the closed market");

out("\n## 5. Restart with the state that a crash right after the Reopen transaction leaves behind\n");
// That crash leaves the store as it was before Reopen: opened, with the reset still marked in progress.
await pause();
const resetsBefore = events().filter((e) => e.type === "deficit" && e.stage === "reset_done").length;
g.store.setMeta("guardian", { opened: true, openingPrice: "5000000", deficitReset: { startedSlot: "0", windDown: true } });
restart(false);
await g.tick();
m = await c.market();
check(!g.state.opened && g.state.afterReset === true && !g.state.deficitReset && m.maxOi === 1n
  && events().filter((e) => e.type === "deficit" && e.stage === "reset_done").length === resetsBefore + 1,
  "restart 2: the guardian finishes the lost bookkeeping, keeps maxOi = 1 and does not reopen the market");

out("\n## 6. The new opening\n");
g.start();
const clearing = await g.open();
await until("the market opens", async () => g.state.opened, 120_000);
m = await c.market();
const cap = (25_000n * E6 * E6) / m.markPrice;
check(clearing.price === Q(12) && m.markPrice === Q(12) && m.maxOi === cap && g.phase(m, false) === "OPEN",
  `the opening auction cleared at ${usd(clearing.price)}: the mark is ${usd(m.markPrice)} and the cap ${usd(m.maxOi)} units`);
check((await codeOf(c.take(gina, ivan, { side: "buy", qty: Q(10) }))) === null, "ordinary trading resumes only now: gina buys 10 from ivan");

out("\n## 7. Money\n");
const tot = async (u: User) => (await chain.tokenBalance(u.token)) + (await c.view(u.portfolio)).equity - WALLET;
const [ra, rc, rb, rd] = [await tot(alice), await tot(carol), await tot(bob), await tot(dan)];
check(rb >= -Q(505) && rb <= -Q(504), `bob lost his collateral: ${usd(rb)}`);
const fee = (q: number) => (BigInt(q) * M0 * 20n) / 10_000n; // 0.2% opening fee of q units at the opening mark
const danLoss = (Q(50) * (markAtDeficit - M0)) / E6;
check(rd === -(danLoss + fee(50)), `dan paid 50 × (${usd(markAtDeficit)} − ${usd(M0)}) = ${usd(danLoss)} plus his opening fee: ${usd(rd)}`);
const paidIn = danLoss + (Q(505) - fee(100)), paidOut = ra + fee(100) + rc + fee(50);
check(paidIn - paidOut >= 0n && paidIn - paidOut <= 10n, `the longs received what the losers paid in, up to rounding dust of at most 0.00001: dan's loss ${usd(danLoss)} and bob's remaining collateral ${usd(Q(505) - fee(100))} = ${usd(paidIn)}`);
const claimA = (Q(100) * (markAtDeficit - M0)) / E6, claimC = (Q(50) * (markAtDeficit - M0)) / E6;
const gotA = ra + fee(100), gotC = rc + fee(50), skew = gotA * claimC - gotC * claimA;
check((skew < 0n ? -skew : skew) <= claimA + claimC,
  `the haircut is pro rata: alice received ${usd(gotA)} of her claim ${usd(claimA)}, carol ${usd(gotC)} of ${usd(claimC)} (${(Number(gotA) / Number(claimA) * 100).toFixed(4)}% each, up to one micro-unit of rounding)`);
const cons = await c.conservation();
check(cons.ok, `vault balanced: ${usd(cons.vault)}`);
const stages = events().filter((e) => e.type === "deficit").map((e) => (e.type === "deficit" ? e.stage : "")).join(" → ");
check(stages.startsWith("started → wind_down → reset_done"), `market events: ${stages}`);

out("\n## 8. Keeper order after two moves in opposite directions\n");
// lou's short stays unsettled over two moves: up past his maintenance margin, then a smaller step down. The last move
// went down, but lou lost on net, so the keeper must settle and liquidate him before it refreshes any long.
const kim = await mk("kim", 3000), lou = await mk("lou", 1215);
await c.placeOrder(lou, { index: 0, side: "ask", price: Q(12), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.take(kim, lou, { side: "buy", qty: Q(100) });
await pause();
// with the guardian paused, the test walks the mark itself: a verified fee, then the permissionless touch and crank
const moveTo = async (target: bigint) => {
  await deliverTestFee(chain, d, target);
  while ((await c.market()).markPrice !== target) {
    await until("two slots since the last oracle update", async () => (await chain.slot()) - (await c.market()).lastOracleSlot >= 2n, 30_000);
    await chain.send("test: FixingFeed Touch + EwmaOracle crank", [O.touchFeed(d.oracle!), O.crank(d.oracle!)]);
  }
  await chain.send("test: FixingFeed Touch (end)", [O.touchFeed(d.oracle!)]);
};
await moveTo(Q(20.6));
await moveTo(Q(20.4));
const louLeg = L.openLegs(L.parsePortfolio(await chain.data(lou.portfolio))).find((l) => l.market.equals(d.market));
check(louLeg !== undefined && louLeg.lastRefreshSlot < (await c.market()).lastOracleSlot,
  "lou's short (collateral 1,215) is still unsettled after the moves 12 → 20.60 → 20.40: a loss of about 840 leaves him below his maintenance margin of about 408, but not bankrupt");
const keeper8 = chain.log.length;
await g.keeper();
const steps8 = await keeperSends(keeper8, [kim, lou, gina, ivan, frank, hank]);
const liqLou = steps8.indexOf("Liquidate lou");
check(liqLou >= 0 && (await c.view(lou.portfolio)).side === "flat" && !L.deficitMode(await chain.data(d.market)),
  "the keeper liquidated lou in this run, after a move down; no deficit");
check(steps8.indexOf("RefreshLeg lou") >= 0 && steps8.indexOf("RefreshLeg lou") < liqLou && ["kim", "gina", "frank"].every((n) => steps8.indexOf(`RefreshLeg ${n}`) > liqLou),
  `the longs, which gained on net, were refreshed only after the liquidation: ${steps8.join(" → ")}`);
out("\nGuardian events:\n");
for (const e of events().filter((e) => e.type !== "fixing")) out(`- ${e.type}: ${e.message}`);
g.stop();
r.finish(`deficit-recovery-${CLUSTER}.md`);
