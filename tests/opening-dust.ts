// Opening with dust positions, on a local validator. A closed market has maxOi = 1 raw unit, so two wallets can
// open a position of 0.000001 units before the opening. The opening must still work: the guardian carries the mark
// to the auction price in band steps, as in a fixing, and then raises the open-interest cap.
//
//   pnpm test:opening-dust      → results/opening-dust-<cluster>.md
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, GUARDIAN, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle } from "../src/guardian/transfer-oracle.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, until } from "./harness.ts";

if (CLUSTER !== "localnet") throw new Error("this test runs on a local validator only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
out(`# Opening with dust positions — ${CLUSTER} — ${new Date().toISOString()}\n`);

const d = await bootstrap(chain, { player: { name: "Dust Test Player", club: null, position: null, fictional: true }, placeholderPrice: E6, say: () => {} });
const c = new Client(chain, d), g = new Guardian(chain, d, admin, new UmaTransferOracle(DATA, d.market), DATA, () => {});
const user = async (name: string) => { const u = await c.createUser(name, Q(5000)); await c.deposit(u, Q(2000)); return u; };
const [alice, bob, carol, dave] = [await user("alice"), await user("bob"), await user("carol"), await user("dave")];

out("## 1. A dust position before the opening");
await c.placeOrder(bob, { index: 0, side: "ask", price: E6, qty: 1n });
await c.take(alice, bob, { side: "buy", qty: 1n });
let mk = await c.market();
check(mk.maxOi === 1n && mk.oiLong === 1n && mk.oiShort === 1n, `the closed market (cap 1 raw unit) let alice buy 0.000001 units from bob at the placeholder ${usd(mk.markPrice)}`);

out("\n## 2. The opening carries the mark");
// 1.00 → 1.30 takes 9 steps of at most 3%; a longer distance tests the same rule with more transactions
const AUCTION = Q(1.3);
await c.placeOrder(carol, { index: 0, side: "bid", price: Q(1.33), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(dave, { index: 0, side: "ask", price: Q(1.27), qty: Q(100), flags: LM.FLAG.PRICE_IMPROVE });
const clearing = await g.open();
mk = await c.market();
check(clearing.price === AUCTION && clearing.qty === Q(100) && !g.state.opened && mk.markPrice === (E6 * 103n) / 100n && mk.maxOi === 1n,
  `POST /admin/open started the opening at the auction price ${usd(clearing.price)} without snapping: the oracle's first step took the mark to ${usd(mk.markPrice)} (3%), the market is still closed`);
const started = g.store.events().items.find((e) => e.type === "guardian" && /The opening started/.test(e.message));
check(!!started, `an event explains it: "${started?.message}"`);
const t0 = Date.now();
g.start();
await until("the market opens", async () => g.state.opened);
const endSlot = Number(await chain.slot());
await until("the indexer catches up", async () => (g.indexer.health.lastSlot ?? 0) >= endSlot);
g.stop();
mk = await c.market();
const marks = g.store.marks().filter((m) => m.kind === "opening");
const steps = marks.map((m, i) => (i === 0 ? 0n : (BigInt(m.price) - BigInt(marks[i - 1].price)) * 10_000n / BigInt(marks[i - 1].price)));
check(mk.markPrice === AUCTION && mk.maxOi === (GUARDIAN.oiCapUsd * E6) / AUCTION,
  `after ${Math.round((Date.now() - t0) / 1000)} s the mark is ${usd(mk.markPrice)} and the open-interest cap ${usd(mk.maxOi)} units: the market is open`);
check(marks.length >= 9 && steps.every((s) => s <= 300n),
  `${marks.length} oracle updates of kind "opening" carried the mark from 1.00 to ${usd(AUCTION)}, each at most 3% (the largest ${Number(steps.reduce((a, b) => (b > a ? b : a), 0n)) / 100}%)`);
const opened = g.store.events().items.find((e) => e.type === "market_opened");
check(opened?.message === "The market opened at €1.30m; the opening auction matched 100 units.", `event: "${opened?.message}"`);

out("\n## 3. The dust positions stay");
const [va, vb] = [await c.view(alice.portfolio), await c.view(bob.portfolio)];
check(va.side === "long" && va.qty === 1n && vb.side === "short" && vb.qty === 1n, "alice is still long and bob still short 0.000001 units: the opening closed nobody");
const cons = await c.conservation();
check(cons.ok, `money is conserved: vault ${usd(cons.vault)} = capital + pool + protocol buckets`);
out("\nThe closed state (maxOi = 1 raw unit) still allows positions of 0.000001 units. A true closed state would need a change of the core.");
r.finish(`opening-dust-${CLUSTER}.md`);
