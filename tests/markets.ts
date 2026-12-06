// Several markets in one guardian process: a second market on the first one's programs and test-USDC mint with its own
// Dex, both opened at their listing prices, trades in both, the API under /m/<slug>/, and the operator's retirement of
// one market with open positions (closed to new positions, nothing force-closed) while the other keeps trading.
//
//   pnpm localnet          (terminal 1)
//   pnpm test:markets      (terminal 2)   → results/markets-<cluster>.md
import fs from "fs";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap, loadDeployments, marketFile } from "../src/deployment.ts";
import { Client } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, GUARDIAN, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle } from "../src/guardian/transfer-oracle.ts";
import { startApi } from "../src/guardian/api.ts";
import { hashPassword } from "../src/guardian/auth.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, until, testOperator, apiCaller } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this run mints test USDC from the admin key and retires a market; it runs on localnet only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.rmSync(marketFile("two"), { force: true });
out(`# Several markets — ${CLUSTER} — ${new Date().toISOString()}\n`);

const player = (name: string) => ({ name, club: "Test FC (fictional)", position: null, fictional: true });
const d1 = await bootstrap(chain, { player: player("Market One"), placeholderPrice: Q(1), say: () => {} });
const d2 = await bootstrap(chain, { base: d1, slug: "two", player: player("Market Two"), placeholderPrice: Q(2), say: () => {} });
check(d2.mint.equals(d1.mint) && !d2.dex.equals(d1.dex) && d2.percolator.equals(d1.percolator) && d2.feeVault.equals(d1.feeVault),
  "the second market has its own Dex on the same programs, test-USDC mint and fee vault");
check(loadDeployments().map((d) => d.slug).join(",") === "1,two", "the guardian finds both records: the first one (slug = its market id) and data/markets/two");

const guardian = (d: typeof d1) => new Guardian(chain, d, admin, new UmaTransferOracle(DATA, d.market), DATA);
const g1 = guardian(d1), g2 = guardian(d2);
const operator = testOperator();
const api = startApi([g1, g2], { host: GUARDIAN.apiHost, port: GUARDIAN.apiPort, operator: { username: operator.username, passwordHash: await hashPassword(operator.password) },
  publicRpc: RPC, faucet: new Faucet(chain, d1, admin, DATA, g1.store) });
g1.start(); g2.start();
const call = apiCaller(`http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`, operator);

for (const [slug, price] of [["1", Q(1)], ["two", Q(2)]] as const) {
  const res = await call("POST", `/m/${slug}/admin/open`, { atMark: true }, true);
  check(res.status === 200 && res.body.phase === "OPEN" && res.body.markPrice === price.toString(), `market ${slug} opened at its listing price ${usd(price)} through /m/${slug}/admin/open`);
}

const c1 = new Client(chain, d1), c2 = new Client(chain, d2);
const trade = async (c: Client, price: bigint, tag: string) => {
  const maker = await c.createUser(`${tag}-maker`, Q(5000)), taker = await c.createUser(`${tag}-taker`, Q(5000));
  await c.deposit(maker, Q(2000)); await c.deposit(taker, Q(2000));
  await c.placeOrder(maker, { index: 0, side: "ask", price: price + price / 100n, qty: Q(100) });
  await c.take(taker, maker, { side: "buy", qty: Q(100) });
  return { maker, taker };
};
const one = await trade(c1, Q(1), "one"), two = await trade(c2, Q(2), "two");
const [m1, m2] = [await c1.market(), await c2.market()];
check(m1.oiLong === Q(100) && m2.oiLong === Q(100), "a taker bought 100 units from a maker in each market; each market holds only its own open interest");

const listed = await call("GET", "/markets");
check(listed.body.map((m: { slug: string; phase: string }) => `${m.slug}:${m.phase}`).join(",") === "1:OPEN,two:OPEN", "GET /markets lists both markets with their slugs");
check((await call("GET", "/m/two/state")).body.markPrice === m2.markPrice.toString() && (await call("GET", "/state")).body.markPrice === m1.markPrice.toString(),
  "GET /m/two/state reads market two; GET /state reads the default market (the first one)");

out("\nThe operator retires market 1 while the taker is long 100 and the maker short 100.\n");
const retired = await call("POST", "/m/1/admin/retire", {}, true);
const closedCap = (await c1.market()).maxOi;
check(retired.status === 200 && retired.body.phase === "RETIRED" && closedCap === 1n, "POST /m/1/admin/retire closed market 1 to new positions (maxOi 1); its phase is RETIRED");
check((await call("POST", "/m/1/admin/retire", {}, true)).status === 409 && (await call("POST", "/m/1/admin/open", { atMark: true }, true)).status === 409,
  "a second retirement and an opening of the retired market are refused");
const held = await c1.market();
check(held.status === L.STATUS.ACTIVE && held.oiLong === Q(100) && (await c1.view(one.taker.portfolio)).side === "long" && (await c1.view(one.maker.portfolio)).side === "short",
  "no position was closed: the taker is still long 100 and the maker short 100");
const oracleBefore = held.lastOracleSlot;
await until("the guardian keeps cranking market 1", async () => (await c1.market()).lastOracleSlot > oracleBefore, 120_000);
check((await c1.market()).lastOracleSlot > oracleBefore, "the guardian keeps cranking the retired market, so the oracle stays fresh for the holders");
const newcomer = await c1.createUser("one-newcomer", Q(1000));
await c1.deposit(newcomer, Q(500));
await c1.placeOrder(one.maker, { index: 1, side: "bid", price: Q(1) - Q(1) / 100n, qty: Q(100) });
const refused = await c1.take(newcomer, one.maker, { side: "sell", qty: Q(10), mode: 0 }).then(() => false, () => true);
check(refused, "a new position on the retired market is refused by the core");
// as an operator agent does on a retired market (agents/src/state.ts exitOrder): the short rests a reduce-only bid at the mark
await c1.placeOrder(one.maker, { index: 1, side: "bid", price: (await c1.market()).markPrice, qty: Q(100), flags: LM.FLAG.REDUCE_ONLY });
await c1.take(one.taker, one.maker, { side: "sell", qty: Q(100), mode: 1 });
const [vm, vt] = [await c1.view(one.maker.portfolio), await c1.view(one.taker.portfolio)];
check(vm.side === "flat" && vt.side === "flat", "the long holder closed against the short holder's reduce-only bid at the mark (both sides reduce): both are flat");
const before = await chain.tokenBalance(one.taker.token), equity = (await c1.view(one.taker.portfolio)).equity;
await c1.withdraw(one.taker, equity);
check((await chain.tokenBalance(one.taker.token)) - before === equity && equity > Q(1900), `the taker withdrew all collateral after the retirement: ${usd(equity)} test USDC`);
check((await c1.conservation()).ok && (await c2.conservation()).ok, "both vaults balance");

const m2after = await c2.market();
check(m2after.status === L.STATUS.ACTIVE && m2after.oiLong === Q(100) && (await c2.view(two.taker.portfolio)).side === "long", "market two is not affected: still open, the taker still long 100");
const list2 = await call("GET", "/markets");
check(list2.body.map((m: { slug: string; phase: string }) => `${m.slug}:${m.phase}`).join(",") === "1:RETIRED,two:OPEN", "GET /markets shows market 1 retired and market two open");
check((await call("GET", "/state")).body.markPrice === m2after.markPrice.toString(), "the routes without a prefix now serve market two, the first market that is not retired");
const events = g1.store.events({ limit: 50 }).items.map((e) => e.message);
check(events.some((m) => /retired this test market/.test(m)) && !g1.store.events({ limit: 50 }).items.some((e) => e.type === "deficit"),
  "market 1's events say that it was retired, with no deficit events");

api.close(); g1.stop(); g2.stop();
r.finish(`markets-${CLUSTER}.md`);
