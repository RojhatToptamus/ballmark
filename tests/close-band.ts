// Measurement on a local validator: can a close in which both sides reduce (core trade mode 1) execute outside the
// ±3% band, can an extreme close price create bad debt, and does such a close move the mark or the premium?
// The core leaves the spread of a mode-1 close unclamped when the taker gives a limit price (Program.lean
// tradeCore, applyExecSpread with allowWideClose); the LimitMatcher then skips its band check (tryFillOrderSlot,
// allowWide). Nothing here changes programs, planner or fees; the script only records what the chain does.
//
//   pnpm test:close-band      → results/close-band-<cluster>.md
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client, User } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { LM } from "../src/percolator/index.ts";
import { fillIxs } from "../src/sdk/instructions.ts";
import { Report, usd, Q } from "./harness.ts";

if (CLUSTER !== "localnet") throw new Error("this measurement runs on a local validator only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
out(`# Mode-1 closes outside the trade band — ${CLUSTER} — ${new Date().toISOString()}\n`);

const d = await bootstrap(chain, { player: { name: "Band Test Player", club: null, position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {} });
const c = new Client(chain, d), g = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA, () => {});
const user = async (name: string, dep: number) => { const u = await c.createUser(name, Q(5000)); await c.deposit(u, Q(dep)); return u; };
const alice = await user("alice", 2000), bob = await user("bob", 1000);
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await g.open();
await c.take(alice, bob, { side: "buy", qty: Q(100) });
await c.cancelAll(alice);
out("Start: alice long 100, bob short 100, both opened at the mark 5.00 (band 4.85 to 5.15). The guardian loop does not run, so the mark changes only if a trade changes it.\n");

/** alice sells `qty` into bob's bid at `price` in `mode`, with or without a taker limit. Returns the error code or the
 *  measured changes. */
async function close(label: string, price: bigint, qty: bigint, o: { mode: 1 | 4; limit: boolean; flags: number; index: number }) {
  await c.placeOrder(bob, { index: o.index, side: "bid", price, qty, flags: o.flags });
  const [mk0, a0, b0] = [await c.market(), await c.view(alice.portfolio), await c.view(bob.portfolio)];
  const ixs = (await fillIxs(chain.conn, c.cfg, alice.kp.publicKey, alice, "sell", [{ maker: bob, qty, limitPrice: o.limit ? price : 0n, mode: o.mode }])).ixs;
  const code = await chain.simulate(ixs);
  if (code === null) await chain.send(`alice: ${label}`, ixs, [alice.kp]);
  const [mk1, a1, b1] = [await c.market(), await c.view(alice.portfolio), await c.view(bob.portfolio)];
  await c.cancelAll(bob);
  return { code, mark: [mk0.markPrice, mk1.markPrice], premium: [mk0.premiumE6, mk1.premiumE6], alice: a1.equity - a0.equity, bob: b1.equity - b0.equity,
    bobCapital: b1.capital, qty: [a0.qty, a1.qty], bobEquity: b1.equity, bobIm: b1.initialMargin };
}
const row = (label: string, m: Awaited<ReturnType<typeof close>>) => out(`| ${label} | ${m.code === null ? "executed" : `rejected (${m.code})`} | ${usd(m.alice)} | ${usd(m.bob)} | ${usd(m.qty[0])} → ${usd(m.qty[1])} | ${usd(m.mark[0])} → ${usd(m.mark[1])} | ${m.premium[0]} → ${m.premium[1]} |`);
out("| case | result | alice equity change | bob equity change | alice position | mark | premium (E6) |\n|---|---|---|---|---|---|---|");

const noLimit = await close("mode 1, no limit, 5.50", Q(5.5), Q(10), { mode: 1, limit: false, flags: LM.FLAG.REDUCE_ONLY, index: 1 });
row("mode 1 without a taker limit, bob's reduce-only bid at 5.50", noLimit);
const wide = await close("mode 1, limit, 5.50", Q(5.5), Q(10), { mode: 1, limit: true, flags: LM.FLAG.REDUCE_ONLY, index: 1 });
row("mode 1 with a taker limit, bob's reduce-only bid at 5.50", wide);
const netted = await close("mode 4, limit, 5.50", Q(5.5), Q(10), { mode: 4, limit: true, flags: 0, index: 2 });
row("netted (mode 4) with a taker limit, plain bid at 5.50", netted);
const far = await close("mode 1, limit, 30.00", Q(30), Q(10), { mode: 1, limit: true, flags: LM.FLAG.REDUCE_ONLY, index: 3 });
row("mode 1 with a limit, bid at 30.00 (6× the mark)", far);
const marginBound = await close("mode 1, limit, 60.00", Q(60), Q(10), { mode: 1, limit: true, flags: LM.FLAG.REDUCE_ONLY, index: 4 });
row("mode 1 with a limit, bid at 60.00 (12×)", marginBound);
const capitalBound = await close("mode 1, limit, 500.00", Q(500), Q(10), { mode: 1, limit: true, flags: LM.FLAG.REDUCE_ONLY, index: 5 });
row("mode 1 with a limit, bid at 500.00 (100×)", capitalBound);
out("");

check(noLimit.code === 301, `(a) without a taker limit the LimitMatcher keeps its band check: no order is eligible (${noLimit.code} noMatchingOrder)`);
check(wide.code === null && wide.alice === Q(5) && wide.bob === -Q(5), `(a) with a taker limit a mode-1 close executes 10% above the mark: bob pays alice the spread 10 × 0.50 = ${usd(wide.alice)}`);
check(netted.code === null && netted.alice === Q(5), "(a) a netted fill that is entirely a close of both positions also executes outside the band");
check(far.code === null && far.alice === Q(250) && far.bobCapital >= 0n, `(b) at 6× the mark the close executes: bob pays ${usd(far.alice)} for closing 10 units; his capital stays ${usd(far.bobCapital)} ≥ 0`);
check(marginBound.code === 107, `(b) a price at which the payer would fall below the initial margin of his remaining position is rejected (${marginBound.code} insufficientMargin)`);
check(capitalBound.code === 108, `(b) a spread larger than the payer's capital is rejected (${capitalBound.code} insufficientFunds)`);
const all = [wide, netted, far];
check(all.every((m) => m.mark[0] === m.mark[1] && m.premium[0] === m.premium[1]), "(c) no executed close changed the mark or the premium: mode 1 does not update the premium EWMA");
const cons = await c.conservation();
check(cons.ok, `money is conserved: vault ${usd(cons.vault)} = capital + pool + protocol buckets`);
if (r.failed === 0) out("\nReading: a close in which both sides reduce can be agreed at any price, as long as the side that pays the spread keeps its capital and its initial margin. It moves money between the two parties only; it creates no bad debt and does not move the mark, so it is an exit between two holders of opposite positions, not a way out of the price deadlock for everyone.");
r.finish(`close-band-${CLUSTER}.md`);
