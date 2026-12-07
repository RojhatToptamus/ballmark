// Several markets in one guardian process: a second market on the first one's programs and test-USDC mint with its own
// Dex, both opened at their listing prices, trades in both, and the API under /m/<slug>/.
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
import { Report, usd, Q, testOperator, apiCaller } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this run mints test USDC from the admin key; it runs on localnet only");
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
};
await trade(c1, Q(1), "one"); await trade(c2, Q(2), "two");
const [m1, m2] = [await c1.market(), await c2.market()];
check(m1.oiLong === Q(100) && m2.oiLong === Q(100), "a taker bought 100 units from a maker in each market; each market holds only its own open interest");

const listed = await call("GET", "/markets");
check(listed.body.map((m: { slug: string; phase: string }) => `${m.slug}:${m.phase}`).join(",") === "1:OPEN,two:OPEN", "GET /markets lists both markets with their slugs");
check((await call("GET", "/m/two/state")).body.markPrice === m2.markPrice.toString() && (await call("GET", "/state")).body.markPrice === m1.markPrice.toString(),
  "GET /m/two/state reads market two; GET /state reads the default market (the first one)");

check((await c1.conservation()).ok && (await c2.conservation()).ok, "both vaults balance");

api.close(); g1.stop(); g2.stop();
// the second record names this run's Dex: a later run on this data directory must not start it again
fs.rmSync(marketFile("two"), { force: true });
r.finish(`markets-${CLUSTER}.md`);
