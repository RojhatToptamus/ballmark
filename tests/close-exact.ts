// A close after ADL, on a local validator. After a fixing with ADL the long side's open interest is below its raw
// basis. A close of `closeQty` (the core's close cap) in one netted fill against a maker who can close only part of
// it ends one raw unit beyond zero: the core closes that part first, rounding the raw reduction up, and then has one
// raw unit too little to hand over. The SDK replays the fill as the core executes it (sdk/math nettedClose) and plans
// exactCloseQty instead, which ends at exactly zero.
//
//   pnpm test:close-exact      → results/close-exact-<cluster>.md
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import * as L from "../src/percolator/index.ts";
import { fillIxs } from "../src/sdk/instructions.ts";
import { simulate } from "../src/sdk/transactions.ts";
import { exactCloseQty, nettedClose, type CloseState } from "../src/sdk/math.ts";
import { planClose } from "../src/sdk/planner.ts";
import { fetchRestingOrders } from "../src/sdk/book.ts";
import { previewClose, previewTake } from "../src/sdk/preview.ts";
import { Report, usd, Q, until } from "./harness.ts";

if (CLUSTER !== "localnet") throw new Error("this test runs on a local validator only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
out(`# A close after ADL — ${CLUSTER} — ${new Date().toISOString()}\n`);

const d = await bootstrap(chain, { player: { name: "Close Test Player", club: null, position: null, fictional: true }, placeholderPrice: E6, say: () => {} });
const oracle = new AdminApprovalOracle(DATA, d.market), c = new Client(chain, d), g = new Guardian(chain, d, admin, oracle, DATA, () => {});
const user = async (name: string, deposit: number) => { const u = await c.createUser(name, Q(5000)); await c.deposit(u, Q(deposit)); return u; };
const [alice, carol, frank, bob, george, dave, erin] = [await user("alice", 2000), await user("carol", 302), await user("frank", 2000), await user("bob", 2000), await user("george", 2000), await user("dave", 2000), await user("erin", 2000)];

out("## 1. Positions and a fixing with ADL");
await c.placeOrder(dave, { index: 0, side: "bid", price: Q(5.1), qty: Q(10), flags: L.LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(erin, { index: 0, side: "ask", price: Q(4.9), qty: Q(10), flags: L.LM.FLAG.PRICE_IMPROVE });
await g.open();
await c.cancelAll(dave); await c.cancelAll(erin);
const sell = async (maker: typeof bob, taker: typeof alice, qty: bigint) => { await c.placeOrder(maker, { index: 0, side: "ask", price: Q(5), qty }); await c.take(taker, maker, { side: "buy", qty }); };
await sell(carol, alice, Q(60)); // carol has the minimum collateral and is liquidated in the fixing
await sell(bob, frank, Q(8));
await sell(george, frank, Q(20));
const claim = await oracle.propose({ player: "Close Test Player", feeEur: "10000000", source: "TEST (fictional)", proposer: "test", documentBase64: Buffer.from("fictional").toString("base64"), documentContentType: "text/plain" });
oracle.decide(claim.id, "REVIEW", "test"); oracle.decide(claim.id, "APPROVE", "test");
g.start();
await until("the fixing is done", async () => oracle.get(claim.id)?.status === "DONE");
g.stop();
let mk = await c.market();
const [va, vb] = [await c.view(alice.portfolio), await c.view(bob.portfolio)];
const pa = va.position!, pb = vb.position!;
check(mk.markPrice === Q(10) && mk.oiLong < mk.rawBasisLong && mk.oiShort === mk.rawBasisShort && pa.side === "long" && pb.side === "short",
  `after the fixing to 10.00 and carol's liquidation, ADL reduced the long side: open interest ${mk.oiLong} < raw basis ${mk.rawBasisLong} (index ${Number(mk.adlLong) / 1e9})`);
out(`- alice: long, raw basis ${pa.rawBasis}, size ${pa.qty} (millionths), close cap ${pa.closeQty}; bob: short, raw basis ${pb.rawBasis}, close cap ${pb.closeQty}`);

out("\n## 2. One fill of closeQty against a maker who can close only part of it");
const state: CloseState = { leg: pa.rawBasis, side: { oi: mk.oiLong, raw: mk.rawBasisLong }, maker: pb.rawBasis, other: { oi: mk.oiShort, raw: mk.rawBasisShort } };
const predicted = nettedClose(state, pa.closeQty), exact = exactCloseQty(state);
await c.placeOrder(bob, { index: 1, side: "bid", price: Q(10), qty: pa.closeQty });
/** alice sells `qty` to bob's bid in one netted fill; the legs of alice in this market after the fill. */
const fill = async (qty: bigint) => (await fillIxs(chain.conn, c.cfg, alice.kp.publicKey, alice, "sell", [{ maker: bob, qty, limitPrice: Q(10), mode: 4 }])).ixs;
const legAfter = (data: Buffer | null) => (data ? L.parsePortfolio(data).legs.find((l) => l.market.equals(d.market) && l.rawBasis > 0n && l.side !== L.SIDE.FLAT) : undefined);
const sim = await simulate(chain.conn, alice.kp.publicKey, await fill(pa.closeQty), { accounts: [alice.portfolio], core: d.percolator });
const crossed = legAfter(sim.accounts[0]);
check(!sim.failure && pb.closeQty < pa.closeQty && crossed?.side === L.SIDE.SHORT && crossed.rawBasis === predicted.opened && predicted.opened > 0n,
  `simulated with closeQty ${pa.closeQty}: bob can close only ${pb.closeQty}, and alice ends SHORT ${crossed?.rawBasis ?? 0n} raw unit(s), as the SDK's replay of the core predicts (${predicted.opened})`);

out("\n## 3. The SDK's exact quantity");
check(exact === pa.closeQty - 1n, `exactCloseQty is ${exact}: one raw unit below closeQty`);
const orders = (await fetchRestingOrders(chain.conn, c.cfg)).orders, market = { markPrice: mk.markPrice, band: { low: Q(9.7), high: Q(10.3) } };
const plan = planClose(orders, pa, { ...market, ...mk }, { excludeOwner: alice.kp.publicKey, makers: new Map([[bob.portfolio.toBase58(), pb.rawBasis]]) });
check(plan.fills.length === 1 && plan.fills[0].qty === exact && plan.unfilledQty === 0n, `planClose with the makers' legs plans one fill of ${plan.fills[0]?.qty} and nothing left`);
const preview = await previewTake(chain.conn, c.cfg, alice.kp.publicKey, alice, { side: "sell", qty: pa.closeQty, reduce: true, excludeOwner: alice.kp.publicKey }, orders);
check(preview.failure === null && preview.plan.fills[0]?.qty === exact && preview.after?.position === null,
  `previewTake for the close plans ${preview.plan.fills[0]?.qty} and its simulation ends with no position`);
const whole = await previewClose(chain.conn, c.cfg, alice.kp.publicKey, alice, orders);
check(whole.failure === null && whole.plan.fills[0]?.qty === exact && whole.after?.position === null && whole.plan.request.reduce === true,
  `previewClose (close the whole position from a fresh read) plans ${whole.plan.fills[0]?.qty} and its simulation ends with no position`);
await chain.send("alice: exact close", await fill(exact), [alice.kp]);
const after = await c.view(alice.portfolio);
check(after.position === null && after.side === "flat", "executed: alice's position is exactly zero, nothing on the other side");
const cons = await c.conservation();
check(cons.ok, `money is conserved: vault ${usd(cons.vault)} = capital + pool + protocol buckets`);
r.finish(`close-exact-${CLUSTER}.md`);
