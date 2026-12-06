// Deficit-mode exit: the keeper is switched off during a transfer fixing, a short's loss outgrows its
// collateral, the late liquidation puts the market into deficit mode, and the guardian resets it
// (StartWindDown → ClearDeadLeg / ForceClosePair → Reopen). Winners are paid pro rata from what the loser had.
//
//   pnpm localnet          (terminal 1)
//   pnpm test:deficit      (terminal 2)   → results/e2e-deficit-<cluster>.md
//
// EXIT_WINDOW_SLOTS=20 (set by the package script) keeps the wind-down wait short. In this scenario ADL empties the
// market before the reset (the ClearDeadLeg branch); tests/deficit-recovery.ts covers ForceClosePair, a fixing that the
// deficit interrupts, resting orders and guardian restarts.
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, ROOT, RPC, IS_LOCAL } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle } from "../src/guardian/transfer-oracle.ts";
import { deliverTestFee } from "../src/oracle/test-guardian.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, until, fixingDone } from "./harness.ts";

if (CLUSTER === "custom") throw new Error("this run mints test USDC from the admin key; it runs on localnet or devnet only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);

const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
out(`# Deficit-mode exit — ${CLUSTER} — ${new Date().toISOString()}\n`);
// a real (not fictional) player: opening at the mark is then allowed only to reopen after a deficit reset
const d = await bootstrap(chain, { player: { name: "Deficit Test Player", club: null, position: null, fictional: false }, placeholderPrice: 1_000_000n, say: () => {} });
const c = new Client(chain, d), oracle = new UmaTransferOracle(DATA, d.market), g = new Guardian(chain, d, admin, oracle, DATA);
g.start();
const WALLET = Q(5000);
const mk = async (n: string, dep: number) => { const u = await c.createUser(n, WALLET); await c.deposit(u, Q(dep)); return u; };
const alice = await mk("alice", 2000), carol = await mk("carol", 2000), bob = await mk("bob", 505);
const refusal = await g.open({ atMark: true }).then(() => null, (e: Error) => e.message);
check(refusal !== null && /fictional player or to reopen after a deficit reset/.test(refusal) && !g.state.opened,
  "before its first opening, a real player's market cannot open at its mark: it opens through the auction");
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(60), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
const crossing = await g.open({ atMark: true }).then(() => null, (e: Error) => e.message);
check(crossing !== null && /orders cross/.test(crossing) && !g.state.opened, "with crossing orders the market opens only through the auction");
await g.open();
check(g.state.opened && (await g.open({ atMark: true }).then(() => false, (e: Error) => /already open/.test(e.message))), "an open market cannot be opened at its mark");
await c.take(alice, bob, { side: "buy", qty: Q(60) }); await c.cancelAll(alice);
await c.take(carol, bob, { side: "buy", qty: Q(40) });
out("Start: alice long 60, carol long 40, bob short 100 (minimum collateral 505), mark 5.00. The keeper is off.\n");
g.keeperEnabled = false;
await deliverTestFee(chain, d, 11_000_000n); // a verified transfer fee reaches the market's feed
await until("carry to 11", fixingDone(g, c, Q(11)), 900_000);
check((await c.market()).markPrice === Q(11), "mark carried to 11.00; bob's loss is 600, his collateral 504 (not liquidated)");
g.keeperEnabled = true;
await g.keeper(true);
check(L.deficitMode(await chain.data(d.market)), "the late liquidation put the market into deficit mode");
await until("guardian resets the market", async () => { const data = await chain.data(d.market); return L.parseMarket(data).status === L.STATUS.ACTIVE && !L.deficitMode(data) && !g.state.deficitReset; }, 900_000);
const m = await c.market();
check(m.status === L.STATUS.ACTIVE && m.oiLong === 0n && m.oiShort === 0n && m.maxOi === 1n && !g.state.opened,
  `the guardian completed the reset: market ${m.statusName}, open interest 0, mark ${usd(m.markPrice)}, closed (maxOi ${m.maxOi}) until a new opening auction`);
const tot = async (u: typeof alice) => (await chain.tokenBalance(u.token)) + (await c.view(u.portfolio)).equity - WALLET;
const [ra, rc, rb] = [await tot(alice), await tot(carol), await tot(bob)];
check(ra > 0n && rc > 0n && ra + rc < Q(600) && rb >= -Q(505), `winners were paid short: alice ${usd(ra)} (full payment 360), carol ${usd(rc)} (full payment 240); bob ${usd(rb)} (deposited 505)`);
check((ra * 40n - rc * 60n < Q(60)) && (rc * 60n - ra * 40n < Q(60)), "the haircut is proportional between the two winners");
const cons = await c.conservation();
check(cons.ok, `vault balanced: ${usd(cons.vault)}`);
const events = () => g.store.events({ limit: 500 }).items.reverse();
await until("the indexer records the liquidation", async () => events().some((e) => e.type === "liquidation"), 60_000);
const stages = events().filter((e) => e.type === "deficit").map((e) => (e.type === "deficit" ? e.stage : "")).join(" → ");
const liq = events().find((e) => e.type === "liquidation");
check(stages === "started → wind_down → reset_done" && liq?.type === "liquidation" && liq.portfolio === bob.portfolio.toBase58() && BigInt(liq.shortfall) > 0n,
  `market events: bob's liquidation with an uncovered loss of ${liq?.type === "liquidation" ? usd(BigInt(liq.shortfall)) : "?"}, then the reset ${stages}`);
// the market stays closed after the reset until the operator opens it; without crossing orders, at the current mark
const before = await c.market();
await g.open({ atMark: true });
const after = await c.market();
check(g.state.opened && after.markPrice === before.markPrice && after.maxOi > 1n,
  `after the deficit reset the operator reopened the real player's market at its current mark ${usd(after.markPrice)} (no orders crossed); the open-interest cap is restored (${usd(after.maxOi)} units)`);
out("\nGuardian events:\n");
for (const e of events().filter((e) => e.type !== "fixing")) out(`- ${e.type}: ${e.message}`);
g.stop();
r.finish(`e2e-deficit-${CLUSTER}.md`);
