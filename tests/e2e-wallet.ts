// Wallet path, end to end: two wallets that use only the browser SDK (src/sdk) and the guardian API client. They sign
// with a Keypair-backed WalletSigner and pay their own fees, as the web app does. The operator side (deployment,
// guardian, API, indexer) runs in this process; the guardian loop is paused while trades are compared with their
// previews, so that no oracle update lands in between.
//
//   pnpm test:wallet      → results/e2e-wallet-<cluster>.md
//
// Covers: faucet, account creation at derived addresses, discovery, deposit, resting orders, the opening auction,
// simulation previews against the confirmed result (fills, trade fee, spread, price-impact fee, account state), a
// partial fill, long and short, a maker without margin dropped from a take, closing with a reduce-only order,
// cancelling, withdrawing, the failure kinds (insufficient collateral, rejected signature, expired blockhash, RPC
// failure), the indexed history (GET /history, /accounts/:owner/activity) against the confirmed transactions, the
// single-guardian lock, and a guardian restart.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, FAUCET, GUARDIAN, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { startApi } from "../src/guardian/api.ts";
import * as sdk from "../src/sdk/index.ts";
import { Report, usd, Q, until } from "./harness.ts";

if (CLUSTER === "custom") throw new Error("the wallet run uses the test faucet; it runs on localnet or devnet only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);

// ------------------------------------------------------------------ operator side
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
out(`# Wallet path — ${CLUSTER} — ${new Date().toISOString()}\n`);
out("Two wallets use only the SDK and the guardian API, sign with keypairs and pay their own fees. Price unit: 1.00 = 1 million EUR.\n");
const d = await bootstrap(chain, { player: { name: "Wallet Test Player", club: null, position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {} });
const ADMIN_TOKEN = crypto.randomBytes(24).toString("hex");
const g = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA, () => {});
// every test wallet calls from 127.0.0.1, so the per-address faucet limit is lifted here
const faucetCfg = { ...FAUCET, perIpPerHour: 1_000 };
const server = startApi(g, { host: GUARDIAN.apiHost, port: GUARDIAN.apiPort, adminToken: ADMIN_TOKEN, publicRpc: RPC, faucet: new Faucet(chain, d, admin, DATA, g.store, faucetCfg) });
g.start();

// ------------------------------------------------------------------ wallet side: API client and SDK only
const api = sdk.createApiClient(`http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`);
await until("guardian healthy", async () => (await api.health()).ok);
// the wallet side throttles its RPC requests as a browser app on a public endpoint would
const rpc = () => new Connection(pub.rpcUrl, { commitment: "confirmed", fetch: sdk.rpcFetch({ maxRps: Number(process.env.RPC_MAX_RPS ?? 0) }) });
const pub = await api.config(), cfg = sdk.chainConfig(pub), conn = rpc();
interface Wallet { name: string; owner: PublicKey; signer: sdk.WalletSigner; portfolio: PublicKey; book: PublicKey }
const statuses: sdk.TxStatus[] = [];
const send = (w: Pick<Wallet, "signer">, ixs: Parameters<typeof sdk.sendAndConfirm>[2]) => sdk.sendAndConfirm(conn, w.signer, ixs, { onStatus: (s) => statuses.push(s) });
const snap = (w: Wallet) => sdk.readUserSnapshot(conn, cfg, w.owner, w);
const failureOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { if (e instanceof sdk.TxFailure) return e; throw e; } };
const book = async () => (await api.book()).orders.map(sdk.orderFromWire);
/** GET /book is refreshed at most once per second; wait until it shows the expected state. */
const bookUntil = async (what: string, cond: (orders: sdk.RestingOrder[]) => boolean) => { await until(what, async () => cond(await book())); return book(); };
const txEvents = async (signature: string) => sdk.parseCoreEvents((await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }))?.meta?.logMessages ?? [], cfg.percolator);
/** Each take as the chain logged it, read right after confirmation (a local validator prunes history within minutes). */
const takes: { signature: string; qty: bigint; price: bigint }[] = [];
async function take(w: Wallet, plan: sdk.TakePlan): Promise<string> {
  const { signature } = await send(w, await sdk.takeIxs(conn, cfg, w.owner, w, plan));
  const ev = (await txEvents(signature)).filter((e) => e.type === "trade");
  takes.push({ signature, qty: ev.reduce((q, e) => q + e.qty, 0n), price: ev[0]?.type === "trade" ? ev[0].execPrice : 0n });
  return signature;
}

out("## 1. Onboarding");
const verified = await sdk.verifyChainConfig(conn, cfg);
check(verified.ok, `the deployment data from GET /config matches the chain (verifyChainConfig): ${verified.problems.join("; ") || "programs, Dex, market, mint and vault as described"}`);
async function onboard(name: string, deposit: bigint): Promise<Wallet> {
  const kp = Keypair.generate(), owner = kp.publicKey, signer = sdk.keypairSigner(kp);
  const grant = await api.faucet(owner.toBase58());
  const empty = await sdk.findTradingAccounts(conn, cfg, owner);
  const created = await sdk.createTradingAccountIxs(conn, cfg, owner);
  statuses.length = 0;
  await send({ signer }, created.ixs);
  const lifecycle = statuses.join(" → ");
  const w: Wallet = { name, owner, signer, portfolio: created.portfolio, book: created.book };
  await send(w, sdk.depositIxs(cfg, owner, w, deposit));
  const s = await snap(w);
  check(empty.portfolio === null && created.signers.length === 0 && created.rentLamports > 0n && lifecycle === "simulating → signing → sending → confirming → confirmed",
    `${name}: no accounts before; one transaction signed by the wallet alone created portfolio and book (rent ${Number(created.rentLamports) / 1e9} SOL); status ${lifecycle}`);
  check(BigInt(grant.usdc) - deposit === s.usdc && s.portfolio?.capital === deposit && s.portfolio.owner.equals(owner),
    `${name}: faucet ${usd(BigInt(grant.usdc))} test USDC, deposited ${usd(deposit)}; wallet ${usd(s.usdc)}, portfolio capital ${usd(s.portfolio?.capital ?? 0n)}`);
  return w;
}
const alice = await onboard("alice", Q(2000)), bob = await onboard("bob", Q(2000));
const again = await sdk.createTradingAccountIxs(conn, cfg, alice.owner);
const found = await sdk.findTradingAccounts(rpc(), cfg, alice.owner);
const viaApi = await api.accounts(alice.owner.toBase58());
check(again.ixs.length === 0 && found.portfolio?.equals(alice.portfolio) === true && found.book?.equals(alice.book) === true && viaApi.portfolio === alice.portfolio.toBase58(),
  "discovery after a restart: the derived addresses find alice's accounts with one RPC call, the API agrees, and account creation has nothing left to do");

out("\n## 2. Orders before the opening");
await send(alice, sdk.placeOrderIxs(cfg, alice.owner, alice, { index: sdk.freeOrderSlot((await snap(alice)).orders)!, side: "bid", price: Q(5.1), qty: Q(100), flags: sdk.ORDER_FLAG.PRICE_IMPROVE }));
await send(bob, sdk.placeOrderIxs(cfg, bob.owner, bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(100), flags: sdk.ORDER_FLAG.PRICE_IMPROVE }));
const early = await sdk.previewTake(conn, cfg, alice.owner, alice, { side: "buy", qty: Q(10), excludeOwner: alice.owner }, await book());
check(early.fills.length === 0 && early.plan.unfilledQty === Q(10) && early.failure === null, "before the opening the mark is the placeholder 1.00, so the auction orders at about 5.00 are outside the trade band: nothing to fill");
await send(bob, sdk.placeOrderIxs(cfg, bob.owner, bob, { index: 1, side: "ask", price: 1_000_000n, qty: Q(10) }));
const closed = await sdk.previewTake(conn, cfg, alice.owner, alice, { side: "buy", qty: Q(10), excludeOwner: alice.owner }, await bookUntil("bob's ask at 1.00", (o) => o.some((x) => x.index === 1 && x.book.equals(bob.book))));
check(closed.failure?.codeName === "oiLimitExceeded" && closed.dropped.length === 0, `an order inside the band is refused by the core before the opening (open-interest cap 1): "${closed.failure ? sdk.describeFailure(closed.failure) : "no failure"}"`);
await send(bob, sdk.cancelOrderIxs(cfg, bob.owner, bob, 1));
const opened = await api.open(ADMIN_TOKEN);
check(opened.phase === "OPEN" && opened.markPrice === "5000000", `the operator opened the market at ${usd(BigInt(opened.markPrice))}`);

out("\n## 3. A take at the mark, previewed and executed");
g.paused = true; // no oracle update between preview and execution; the indexer keeps running
let p = await sdk.previewTake(conn, cfg, alice.owner, alice, { side: "buy", qty: Q(100), excludeOwner: alice.owner }, await book());
check(p.failure === null && p.fills.length === 1 && p.filledQty === Q(100) && p.averagePrice === Q(5) && p.fees.trade === Q(1) && p.fees.spread === 0n && p.fees.impact === 0n,
  `preview: buy ${usd(p.filledQty)} at ${usd(p.averagePrice ?? 0n)} (bob's ask 4.90 with PRICE_IMPROVE fills at the mark); trade fee ${usd(p.fees.trade)}, spread ${usd(p.fees.spread)}, impact ${usd(p.fees.impact)}`);
let before = await snap(alice);
let sig = await take(alice, p.plan);
let after = await snap(alice), ev = (await txEvents(sig)).filter((e) => e.type === "trade");
check(after.portfolio?.equity === p.after?.equity && after.portfolio?.position?.qty === Q(100) && after.portfolio.position.side === "long" && before.portfolio!.equity - after.portfolio.equity === p.fees.trade,
  `confirmed: alice long ${usd(after.portfolio?.position?.qty ?? 0n)}, equity ${usd(after.portfolio?.equity ?? 0n)} = preview ${usd(p.after?.equity ?? 0n)}; paid exactly the previewed fee`);
check(ev.length === 1 && ev[0].type === "trade" && ev[0].mode === 0 && ev[0].qty === Q(100) && ev[0].execPrice === Q(5), "the confirmed transaction logged one core trade event: open, 100 at 5.00");
await send(alice, sdk.cancelOrderIxs(cfg, alice.owner, alice, "all"));

out("\n## 4. A partial fill away from the mark");
await send(bob, sdk.placeOrderIxs(cfg, bob.owner, bob, { index: 1, side: "ask", price: Q(5.1), qty: Q(100) }));
p = await sdk.previewTake(conn, cfg, alice.owner, alice, { side: "buy", qty: Q(40), limitPrice: Q(5.1), excludeOwner: alice.owner },
  await bookUntil("bob's ask at 5.10", (o) => o.some((x) => x.book.equals(bob.book) && x.index === 1)));
before = await snap(alice);
sig = await take(alice, p.plan);
after = await snap(alice);
const paid = before.portfolio!.equity - after.portfolio!.equity;
check(p.filledQty === Q(40) && p.averagePrice === Q(5.1) && p.fees.trade === Q(0.4) && p.fees.spread === Q(4) && p.fees.impact > 0n,
  `preview: 40 at 5.10 (2% above the mark): trade fee ${usd(p.fees.trade)}, spread ${usd(p.fees.spread)} to bob, price-impact fee ${usd(p.fees.impact)}`);
check(paid === p.fees.trade + p.fees.spread + p.fees.impact && after.portfolio?.equity === p.after?.equity,
  `confirmed: alice's equity fell by ${usd(paid)} = fee + spread + impact, as previewed`);
const rest = (await bookUntil("partial fill in the book", (o) => o.some((x) => x.book.equals(bob.book) && x.index === 1 && x.qty !== Q(100)))).find((o) => o.book.equals(bob.book) && o.index === 1);
check(rest?.qty === Q(60), `bob's ask was filled in part: ${usd(rest?.qty ?? 0n)} of 100 remain in the book`);

out("\n## 5. Long and short");
const [sa, sb] = [await snap(alice), await snap(bob)];
check(sa.portfolio?.position?.side === "long" && sa.portfolio.position.qty === Q(140) && sb.portfolio?.position?.side === "short" && sb.portfolio.position.qty === Q(140) && sa.market.oiLong === Q(140),
  `alice long ${usd(sa.portfolio?.position?.qty ?? 0n)}, bob short ${usd(sb.portfolio?.position?.qty ?? 0n)}; open interest ${usd(sa.market.oiLong)}`);

out("\n## 6. Insufficient collateral and a maker without margin");
const tooMuch = await failureOf(send(alice, await sdk.withdrawIxs(conn, cfg, alice.owner, alice, sa.portfolio!.withdrawable + Q(50))));
check(tooMuch?.kind === "simulation" && tooMuch.codeName === "insufficientMargin", `withdrawing more than the free collateral is refused before signing: "${tooMuch ? sdk.describeFailure(tooMuch) : "no failure"}"`);
await send(bob, await sdk.withdrawIxs(conn, cfg, bob.owner, bob, sb.portfolio!.withdrawable - Q(1)));
await send(bob, sdk.placeOrderIxs(cfg, bob.owner, bob, { index: 2, side: "ask", price: Q(5), qty: Q(100) }));
p = await sdk.previewTake(conn, cfg, alice.owner, alice, { side: "buy", qty: Q(100), excludeOwner: alice.owner },
  (await bookUntil("bob's unbacked ask", (o) => o.some((x) => x.book.equals(bob.book) && x.index === 2))).filter((o) => o.index === 2));
check(p.failure === null && p.fills.length === 0 && p.dropped.length === 1 && p.dropped[0].book.equals(bob.book) && p.dropped[0].failure.codeName === "insufficientMargin",
  `bob withdrew his free collateral and rested an ask he cannot back: the preview drops bob (${p.dropped[0]?.failure.codeName}) and plans no fill`);
await send(bob, sdk.cancelOrderIxs(cfg, bob.owner, bob, 2));

out("\n## 7. Closing with a reduce-only order");
await send(bob, sdk.placeOrderIxs(cfg, bob.owner, bob, { index: 3, side: "bid", price: Q(5), qty: Q(140), flags: sdk.ORDER_FLAG.REDUCE_ONLY }));
const pos = (await snap(alice)).portfolio!.position!;
const mkt = (await snap(alice)).market;
const closeBook = await bookUntil("bob's reduce-only bid", (o) => o.some((x) => x.book.equals(bob.book) && x.index === 3));
const plan = sdk.planClose(closeBook, pos, mkt, { excludeOwner: alice.owner });
p = await sdk.previewTake(conn, cfg, alice.owner, alice, plan.request, closeBook);
check(plan.fills.length === 1 && plan.fills[0].mode === 1 && p.filledQty === pos.closeQty && p.fees.trade === 0n && p.after?.position === null,
  `alice's close plan fills bob's reduce-only bid in mode 1 (both sides reduce): ${usd(p.filledQty)} units, no trade fee, no position afterwards`);
await take(alice, p.plan);
const [ca, cb] = [await snap(alice), await snap(bob)];
check(ca.portfolio?.position === null && cb.portfolio?.position === null && ca.market.oiLong === 0n, "confirmed: alice and bob are flat and the open interest is 0");
await send(bob, sdk.cancelOrderIxs(cfg, bob.owner, bob, 1));
const left = await bookUntil("bob's orders gone", (o) => !o.some((x) => x.book.equals(bob.book))).catch(() => book());
check(!left.some((o) => o.book.equals(bob.book)), "bob cancelled his remaining ask: no orders of bob in the book");

out("\n## 8. Withdrawal");
const w0 = await snap(alice);
await send(alice, await sdk.withdrawIxs(conn, cfg, alice.owner, alice, w0.portfolio!.capital));
const w1 = await snap(alice);
check(w1.portfolio?.capital === 0n && w1.usdc === w0.usdc + w0.portfolio!.capital, `alice withdrew all ${usd(w0.portfolio!.capital)} to her wallet: wallet ${usd(w1.usdc)}`);

out("\n## 9. Failure kinds");
const refusing: sdk.WalletSigner = { publicKey: alice.owner, signTransaction: async () => { throw new Error("User rejected the request."); } };
const rejected = await failureOf(sdk.sendAndConfirm(conn, refusing, sdk.depositIxs(cfg, alice.owner, alice, Q(1))));
check(rejected?.kind === "rejected", `a wallet that declines: kind ${rejected?.kind}, "${rejected ? sdk.describeFailure(rejected) : ""}"`);
const offline = await failureOf(sdk.sendAndConfirm(new Connection("http://127.0.0.1:9", "confirmed"), alice.signer, sdk.depositIxs(cfg, alice.owner, alice, Q(1))));
check(offline?.kind === "rpc" && offline.signature === undefined, `an unreachable RPC endpoint: kind ${offline?.kind}, "${offline ? sdk.describeFailure(offline) : ""}"`);
// a wallet that signs only after the blockhash expired (a user who waits too long in the wallet window)
const slow: sdk.WalletSigner = {
  publicKey: alice.owner,
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    const hash = (tx as VersionedTransaction).message.recentBlockhash;
    await until("blockhash expiry", async () => !(await conn.isBlockhashValid(hash, { commitment: "confirmed" })).value);
    return alice.signer.signTransaction(tx);
  },
};
const usdcBefore = (await snap(alice)).usdc;
const expired = await failureOf(sdk.sendAndConfirm(conn, slow, sdk.depositIxs(cfg, alice.owner, alice, Q(1))));
check(expired?.kind === "expired" && (await snap(alice)).usdc === usdcBefore, `a transaction signed after its blockhash expired: kind ${expired?.kind}, nothing executed; "${expired ? sdk.describeFailure(expired) : ""}"`);

out("\n## 10. Indexed history against the chain");
const endSlot = await conn.getSlot("confirmed");
await until("the indexer catches up", async () => ((await api.health()).indexer.lastSlot ?? 0) >= endSlot);
const trades = (await api.trades({ limit: 50 })).items;
const same = takes.every((t) => trades.some((x) => x.signature === t.signature && BigInt(x.qty) === t.qty && BigInt(x.price) === t.price
  && x.taker.owner === alice.owner.toBase58() && x.maker.owner === bob.owner.toBase58() && x.takerSide === (t === takes[2] ? "sell" : "buy")));
check(trades.length === takes.length && same, `GET /history/trades lists exactly the ${takes.length} confirmed takes with the quantities and prices their transactions logged`);
const [t3, t4, t7] = takes.map((t) => trades.find((x) => x.signature === t.signature)!);
check(t3.fees?.trade === Q(1).toString() && t3.fees.impact === "0" && t4.fees === null && t7.fees?.trade === "0" && t7.fees.impact === "0",
  "indexed fees: 1.00 and no impact fee at the mark; unknown when the taker paid a spread (the impact fee is in no event); none for the mode-1 close");
const count = (items: sdk.Activity[], type: sdk.Activity["type"]) => items.filter((a) => a.type === type).length;
const aliceAct = (await api.activity(alice.owner.toBase58(), { limit: 100 })).items, bobAct = (await api.activity(bob.owner.toBase58(), { limit: 100 })).items;
check(count(aliceAct, "faucet") === 1 && count(aliceAct, "account_created") === 1 && count(aliceAct, "deposit") === 1 && count(aliceAct, "order_placed") === 1
  && count(aliceAct, "order_cancelled") === 1 && count(aliceAct, "trade") === 3 && count(aliceAct, "withdraw") === 1 && aliceAct.length === 9,
  "alice's activity: faucet, account, one deposit, one order and its cancellation, three trades, one withdrawal; the declined, offline and expired deposits left no trace");
check(count(bobAct, "order_placed") === 5 && count(bobAct, "order_cancelled") === 3 && bobAct.filter((a) => a.type === "trade" && a.role === "maker").length === 3 && count(bobAct, "withdraw") === 1,
  "bob's activity: five orders placed, three cancelled, three fills as maker, one withdrawal");
const marks = (await api.markHistory()).points;
check(marks.some((m) => m.kind === "opening" && m.price === "5000000") && marks.every((m) => m.kind !== "unknown"), `GET /history/mark: the oracle update after the auction at 5.00 is indexed with kind "opening" (${marks.length} update${marks.length === 1 ? "" : "s"} in all)`);

out("\n## 11. One guardian per market, and a restart");
const second = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA, () => {});
let refused = "";
try { second.start(); } catch (e) { refused = (e as Error).message; }
check(/already running/.test(refused), `a second guardian for the same market refuses to start: "${refused}"`);
g.stop();
server.close();
const restarted = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA, () => {});
const server2 = startApi(restarted, { host: GUARDIAN.apiHost, port: GUARDIAN.apiPort, adminToken: ADMIN_TOKEN, publicRpc: RPC, faucet: new Faucet(chain, d, admin, DATA, restarted.store, faucetCfg) });
restarted.start();
// the client's kept-alive connection to the old server is reset once, so a failed request counts as "not yet"
await until("the restarted guardian is healthy", () => api.health().then((h) => h.ok, () => false));
const kept = await api.state(), keptTrades = (await api.trades()).items.length;
check(kept.phase === "OPEN" && keptTrades === takes.length, `after a restart the guardian still knows the market is open (${kept.phase}) and the indexed history is kept (${keptTrades} trades)`);
await send(alice, sdk.depositIxs(cfg, alice.owner, alice, Q(10)));
const seen = await until("the restarted indexer records a new deposit", async () => (await api.activity(alice.owner.toBase58())).items.some((a) => a.type === "deposit" && a.amount === Q(10).toString())).then(() => true, () => false);
check(seen, "the restarted indexer continues: alice's new deposit of 10 appears in her activity");

restarted.stop();
server2.close();
r.finish(`e2e-wallet-${CLUSTER}.md`);
