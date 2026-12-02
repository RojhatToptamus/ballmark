// End-to-end run of one player market. Every step is a real transaction against the deployed Percolator core
// and LimitMatcher; every balance below is read back from on-chain accounts. The guardian service (follower
// oracle, keeper, transfer fixing) runs in this process together with its HTTP API.
//
//   pnpm localnet        (terminal 1)
//   pnpm test:e2e        (terminal 2)   → results/e2e-<cluster>.md
//
// Covers: market creation, opening auction, deposits, long/short through the order book, internal oracle,
// withdrawal with an open position, official transfer fixing (5 → 10) with liquidation and ADL, the market
// continuing at the new price, closing, withdrawal, conservation of money.
import fs from "fs";
import http from "http";
import path from "path";
import { Chain, loadAdminKeypair, TxError } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client, User } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, GUARDIAN, ROOT, RPC, IS_LOCAL } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { startApi } from "../src/guardian/api.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, near, sleep, until } from "./harness.ts";

if (CLUSTER === "custom") throw new Error("the e2e run mints test USDC from the admin key; it runs on localnet or devnet only");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);

const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL);
const chain = new Chain(RPC, admin);
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });

out(`# End-to-end run — ${CLUSTER} — ${new Date().toISOString()}\n`);
out("Every step is a real transaction; balances are read from on-chain accounts. Price unit: 1.00 = 1 million EUR. The player and the document are fictional.\n");

// ------------------------------------------------------------------ 1. deployment and market creation
out("## 1. Deployment and market creation");
const d = await bootstrap(chain, { player: "Demo Player", placeholderPrice: 1_000_000n, say: () => {} });
const c = new Client(chain, d);
out(`- core \`${d.percolator.toBase58()}\`, LimitMatcher \`${d.limitMatcher.toBase58()}\``);
out(`- market \`${d.market.toBase58()}\` (CreateMarket \`${d.signatures.createMarket}\`)`);
let mk = await c.market();
check(mk.imBps === 10_000n && mk.maxOi === 1n && mk.status === L.STATUS.ACTIVE, `market created 1x (imBps ${mk.imBps}) and closed (maxOi ${mk.maxOi}); placeholder price ${usd(mk.markPrice)}`);

const ADMIN_TOKEN = "e2e-admin-token";
const oracle = new AdminApprovalOracle(DATA);
const g = new Guardian(chain, d, admin, oracle, DATA, (s) => console.log(s));
const api = startApi(g, GUARDIAN.apiPort, ADMIN_TOKEN);
g.start();
const API = `http://127.0.0.1:${GUARDIAN.apiPort}`;
const call = async (method: string, p: string, body?: unknown, adminAuth = false) => {
  const res = await fetch(API + p, { method, headers: { "content-type": "application/json", ...(adminAuth ? { "x-admin-token": ADMIN_TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() as any };
};
// the fixture document is served over HTTP so that the oracle really downloads it
const docServer = http.createServer((_q, res) => { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); res.end(fs.readFileSync(path.join(ROOT, "fixtures", "sample-disclosure.txt"))); }).listen(8788, "127.0.0.1");

// ------------------------------------------------------------------ 2. users and deposits
out("\n## 2. Users and collateral deposits");
const WALLET = Q(5000);
const mkUser = async (name: string, deposit: number) => { const u = await c.createUser(name, WALLET); await c.deposit(u, Q(deposit)); return u; };
const alice = await mkUser("alice", 2000), bob = await mkUser("bob", 3000), carol = await mkUser("carol", 505), maker = await mkUser("maker", 3000), dave = await mkUser("dave", 1000), erin = await mkUser("erin", 1000);
const users: User[] = [alice, bob, carol, maker, dave, erin];
const total = async (u: User) => (await chain.tokenBalance(u.token)) + (await c.view(u.portfolio)).equity;
async function table(title: string) {
  const m = await c.market();
  out(`\n**${title}** — mark ${usd(m.markPrice)}, open interest ${usd(m.oiLong)} / ${usd(m.oiShort)} units\n\n| account | wallet | portfolio (capital + locked) | position | withdrawable | total − start |\n|---|---|---|---|---|---|`);
  for (const u of users) { const v = await c.view(u.portfolio), w = await chain.tokenBalance(u.token); out(`| ${u.name} | ${usd(w)} | ${usd(v.equity)} | ${v.side === "flat" ? "—" : `${v.side} ${usd(v.qty)}`} | ${usd(v.withdrawable)} | ${usd(w + v.equity - WALLET)} |`); }
}
/** A consistent reading while the guardian keeps moving the mark: settle every open position, read the mark
 *  and each account's total (wallet + equity + pending profit), and retry if an oracle update interleaved. */
async function snapshot(): Promise<{ mark: bigint; totals: Map<string, bigint> }> {
  for (;;) {
    const before = await c.market();
    const open: User[] = []; for (const u of users) if ((await c.view(u.portfolio)).side !== "flat") open.push(u);
    try { for (let pass = 0; pass < 2 && open.length; pass++) await chain.send("test: RefreshLeg (snapshot)", open.map((u) => c.refreshIx(u.portfolio))); }
    catch (e) { if (!(e instanceof TxError)) throw e; continue; }
    const totals = new Map<string, bigint>();
    for (const u of users) { const v = await c.view(u.portfolio); totals.set(u.name, (await chain.tokenBalance(u.token)) + v.equity + v.pendingProfit); }
    const after = await c.market();
    if (after.lastOracleSlot === before.lastOracleSlot) return { mark: after.markPrice, totals };
  }
}
check((await c.view(alice.portfolio)).equity === Q(2000) && (await chain.tokenBalance(alice.token)) === Q(3000), "alice: 2,000 of her 5,000 test USDC are in the portfolio, 3,000 in the wallet");
const codeOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { if (e instanceof TxError) return e.code ?? -1; throw e; } };

// ------------------------------------------------------------------ 3. opening auction
out("\n## 3. Opening auction");
check((await chain.simulate(await c.bilateralIxs(alice, bob, 0, Q(1)), [alice.kp, bob.kp])) === 114, "before the opening the core rejects opening a position (114 oiLimitExceeded)");
await c.placeOrder(alice, { slot: 0, isBuy: true, limitPrice: Q(5.1), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { slot: 0, isBuy: false, limitPrice: Q(4.9), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
check((await call("POST", "/admin/open")).status === 401, "an opening request without the admin token is rejected (HTTP 401)");
const opening = await call("POST", "/admin/open", {}, true);
mk = await c.market();
check(opening.status === 200 && mk.markPrice === Q(5) && mk.maxOi === Q(5000), `auction: bid 5.10 and ask 4.90 → mark ${usd(mk.markPrice)}; open-interest cap ${usd(mk.maxOi)} units (25,000 USDC / mark)`);

// ------------------------------------------------------------------ 4. long / short through the order book
out("\n## 4. Long and short through the order book");
await c.take(alice, bob, { takerIsLong: true, maxQty: Q(200) });
await c.cancelAll(alice);
await c.placeOrder(carol, { slot: 0, isBuy: false, limitPrice: Q(5), qty: Q(100) });
await c.take(alice, carol, { takerIsLong: true, maxQty: Q(100) });
let va = await c.view(alice.portfolio), vb = await c.view(bob.portfolio), vc = await c.view(carol.portfolio);
check(va.side === "long" && va.qty === Q(300) && vb.side === "short" && vb.qty === Q(200) && vc.qty === Q(100), `alice long ${usd(va.qty)}, bob short ${usd(vb.qty)}, carol short ${usd(vc.qty)} (at 5.00)`);
check(va.equity === Q(2000 - 3) && vb.equity === Q(3000 - 2) && vc.equity === Q(505 - 1), `opening fee 0.2%: alice ${usd(va.equity)}, bob ${usd(vb.equity)}, carol ${usd(vc.equity)}`);
check(va.initialMargin === Q(1500), `alice's initial margin is the full notional: ${usd(va.initialMargin)} (1x)`);

// ------------------------------------------------------------------ 5. order book + internal oracle
out("\n## 5. Order book and internal oracle");
await c.placeOrder(maker, { slot: 0, isBuy: false, limitPrice: Q(5.15), qty: Q(100) });
await c.placeOrder(maker, { slot: 1, isBuy: true, limitPrice: Q(4.85), qty: Q(100) });
const book = (await call("GET", "/book")).body as any[];
check(book.length === 2 && book.some((o) => o.isBuy && o.limitPrice === "4850000") && book.some((o) => !o.isBuy && o.limitPrice === "5150000"), `aggregated book (service view): ${book.map((o) => `${o.isBuy ? "bid" : "ask"} ${usd(BigInt(o.qty))} @ ${usd(BigInt(o.limitPrice))}`).join(", ")}`);
await c.take(dave, maker, { takerIsLong: true, maxQty: Q(40), limitPrice: Q(5.15) });
mk = await c.market();
const prem0 = mk.premiumE6;
check(prem0 > 0n && mk.markPrice === Q(5), `dave bought 40 units at 5.15: mark still ${usd(mk.markPrice)}, trade premium ${Number(prem0) / 1e4}%`);
const aliceBefore = await total(alice);
await until("follower crank moves the mark", async () => (await c.market()).markPrice > Q(5));
await until("keeper refreshes alice", async () => (await c.view(alice.portfolio)).lastRefreshSlot > 0n && (await c.view(alice.portfolio)).equity > Q(1997));
const s1 = await snapshot();
const mark1 = s1.mark;
mk = await c.market();
check(mark1 > Q(5) && mk.premiumE6 < prem0, `the guardian's follower rule moved the mark to ${usd(mark1)}; remaining premium ${Number(mk.premiumE6) / 1e4}%`);
check(near(s1.totals.get("alice")! - aliceBefore, (Q(300) * (mark1 - Q(5))) / E6, 5n), `alice's on-chain profit = 300 × (${usd(mark1)} − 5) = ${usd((Q(300) * (mark1 - Q(5))) / E6)} · actual: ${usd(s1.totals.get("alice")! - aliceBefore)}`);
await table("After trading");

// ------------------------------------------------------------------ 6. withdrawal with an open position
out("\n## 6. Withdrawal with an open position");
va = await c.view(alice.portfolio);
check((await chain.simulate(await c.withdrawIxs(alice, va.withdrawable + Q(5)), [alice.kp])) === 107, `alice cannot withdraw more than the withdrawable amount (${usd(va.withdrawable)}) (107 insufficientMargin)`);
const w0 = await chain.tokenBalance(alice.token);
await c.withdraw(alice, Q(100));
check((await chain.tokenBalance(alice.token)) === w0 + Q(100), "alice withdrew 100 USDC to her wallet");

// ------------------------------------------------------------------ 7. official transfer fixing
out("\n## 7. Official transfer fixing: fee EUR 10,000,000 (mark 5 → 10)");
const F = 10_000_000n;
const proposal = await call("POST", "/fixings", { player: "Demo Player", feeEur: F.toString(), source: "TEST (fictional disclosure)", proposer: "erin", documentUrl: "http://127.0.0.1:8788/sample-disclosure.txt" });
const id = proposal.body.id as string;
check(proposal.status === 201 && proposal.body.status === "PROPOSED" && proposal.body.document.bytes > 0, `proposal stored (${id}); document downloaded: ${proposal.body.document.bytes} bytes, SHA-256 ${String(proposal.body.document.sha256).slice(0, 16)}…`);
await sleep(6_000);
mk = await c.market();
check(mk.maxOi !== 1n && mk.markPrice < Q(5.01) && oracle.get(id)!.status === "PROPOSED", "a proposal alone changes nothing: after 6 s the mark and the cap are unchanged, status PROPOSED");
check((await call("POST", `/fixings/${id}/approve`, {}, true)).status === 400, "approval that skips the review step is rejected (HTTP 400)");
check((await call("POST", `/fixings/${id}/review`, {})).status === 401, "a non-admin cannot start the review (HTTP 401)");
await call("POST", `/fixings/${id}/review`, { note: "checking the document" }, true);
await until("guardian disables new positions", async () => (await c.market()).maxOi === 1n);
out("\nDuring the review (the mark is still the old one), attempted on-chain:\n");
check((await chain.simulate(await c.takeIxs(dave, maker, { takerIsLong: true, maxQty: Q(10), limitPrice: Q(5.2) }), [dave.kp])) === 114, "opening a new position: rejected by the core (114)");
check((await codeOf(c.bilateral(dave, maker, 1, Q(10)))) === null, "mutual close at the old mark (dave and maker, 10 units): accepted — cannot be prevented");
await c.placeOrder(dave, { slot: 0, isBuy: false, limitPrice: (await c.market()).markPrice, qty: Q(10) });
const handoff = await codeOf(c.take(erin, dave, { takerIsLong: true, maxQty: Q(10) }));
check(handoff === null, `hand-off (dave sells 10 units of his long to erin at the old mark): ${handoff === null ? "accepted — cannot be prevented" : `rejected (${handoff} ${L.leanErrorName(handoff)})`}`);
vb = await c.view(bob.portfolio);
const bobFree = vb.withdrawable;
const wd = await codeOf(c.withdraw(bob, Q(1500)));
check(wd === null, `the side about to lose (bob, short) withdraws 1,500 USDC of free collateral (withdrawable ${usd(bobFree)}): ${wd === null ? "accepted — cannot be prevented" : `rejected (${wd})`}`);
await table("Just before approval");
const s2 = await snapshot();
const pre = s2.totals, markPre = s2.mark;
const qtyPre = { alice: (await c.view(alice.portfolio)).qty };

await call("POST", `/fixings/${id}/approve`, { note: "disclosure verified" }, true);
await until("carry to F", async () => oracle.get(id)!.status === "DONE", 900_000);
mk = await c.market();
const claim = oracle.get(id)!;
// Premium left over from earlier trades keeps moving the mark after the carry, so compare against the
// guardian's record of the carry and a consistent post-fixing reading rather than against F exactly.
const reachedF = g.state.events.some((e) => e.kind === "fixing" && e.detail === `carry finished at ${F}; market open again`);
const s3 = await snapshot();
const markPost = s3.mark;
check(reachedF && markPost >= F && markPost - F < F / 1000n && mk.status === L.STATUS.ACTIVE, `mark ${usd(markPre)} → ${usd(F)} in ${claim.execution?.steps} oracle updates (now ${usd(markPost)}); the market is open and positions were not closed`);
check(near(mk.maxOi, Q(2500), Q(2.5)), `open-interest cap restored for the new mark: ${usd(mk.maxOi)} units`);
const liq = g.state.events.filter((e) => e.kind === "liquidation");
vc = await c.view(carol.portfolio);
check(liq.length === 1 && vc.side === "flat", `carol (short with minimum collateral) was liquidated on the way: ${liq[0]?.detail.replace(/^\S+ /, "")}`);
const liqMark = BigInt(/at mark (\d+)/.exec(liq[0]?.detail ?? "")?.[1] ?? "0");
vb = await c.view(bob.portfolio);
check(vb.side === "short" && vb.qty === Q(200), `bob (short with enough collateral) stayed open: short ${usd(vb.qty)}`);
check(near(s3.totals.get("bob")! - pre.get("bob")!, -(Q(200) * (markPost - markPre)) / E6, 100n), `bob's loss = 200 × (${usd(markPost)} − ${usd(markPre)}) = ${usd((Q(200) * (markPost - markPre)) / E6)} · actual: ${usd(pre.get("bob")! - s3.totals.get("bob")!)}`);
va = await c.view(alice.portfolio);
// ADL: carol's 100 units are removed from 330 short; every long shrinks by the same ratio
const keep = (q: bigint) => (q * Q(230)) / Q(330);
check(near(va.qty, keep(qtyPre.alice), 10n), `ADL: longs shrank to 230/330 — alice ${usd(qtyPre.alice)} → ${usd(va.qty)} (expected ${usd(keep(qtyPre.alice))})`);
const expAlice = (qtyPre.alice * (liqMark - markPre)) / E6 + (keep(qtyPre.alice) * (markPost - liqMark)) / E6;
const gotAlice = s3.totals.get("alice")! - pre.get("alice")!;
check(near(gotAlice, expAlice, expAlice / 200n), `alice's profit = 300 × (${usd(liqMark)} − ${usd(markPre)}) + ${usd(keep(qtyPre.alice))} × (${usd(markPost)} − ${usd(liqMark)}) = ${usd(expAlice)} · actual: ${usd(gotAlice)} (full payment would be ${usd((qtyPre.alice * (markPost - markPre)) / E6)})`);
let cons = await c.conservation();
check(cons.ok && !L.deficitMode(await chain.data(d.market)), `vault balanced: ${usd(cons.vault)} = capital ${usd(cons.capital)} + pool ${usd(cons.residual)} + protocol ${usd(cons.surplus)}; no deficit`);
await table("After the fixing");

// ------------------------------------------------------------------ 8. the market continues at F
out("\n## 8. The market continues at the new price");
await c.cancelAll(maker);
await c.placeOrder(maker, { slot: 0, isBuy: false, limitPrice: Q(10), qty: Q(20) });
const cont = await codeOf(c.take(erin, maker, { takerIsLong: true, maxQty: Q(5), limitPrice: Q(10) }));
check(cont === null, `erin bought 5 more units at 10.00: ${cont === null ? "accepted" : `rejected (${cont} ${L.leanErrorName(cont)})`}`);

// ------------------------------------------------------------------ 9. close and withdraw
out("\n## 9. Closing and withdrawal");
const closeLo = (await c.market()).markPrice;
await c.bilateral(alice, bob, 1, Q(200));
const closeHi = (await c.market()).markPrice;
vb = await c.view(bob.portfolio);
check(vb.side === "flat", "alice and bob closed 200 units against each other at the mark; bob has no position left");
await c.withdraw(bob, vb.capital);
const bobWallet = await chain.tokenBalance(bob.token);
// bob opened at exactly 5.00 and closed at the mark of the closing transaction (between the two readings)
const bobAt = (m: bigint) => WALLET - Q(2) - (Q(200) * (m - Q(5))) / E6;
check(bobWallet <= bobAt(closeLo) + 100n && bobWallet >= bobAt(closeHi) - 100n, `bob withdrew everything: wallet ${usd(bobWallet)} = 5,000 − 2 fee − 200 × (${usd(closeLo)} − 5)`);
va = await c.view(alice.portfolio);
// `withdrawable` is as of the last refresh; leave a little room for a mark update before the withdrawal lands
await c.withdraw(alice, va.withdrawable - Q(1));
const aliceWallet = await chain.tokenBalance(alice.token);
check(aliceWallet > WALLET, `alice withdrew her profit: wallet ${usd(aliceWallet)} (start 5,000); ${usd((await c.view(alice.portfolio)).qty)} units of her long are still open`);
await table("Final state");
cons = await c.conservation();
let sum = cons.vault + (await chain.tokenBalance(d.keeperToken)) + (await chain.tokenBalance(d.feeVault));
for (const u of users) sum += await chain.tokenBalance(u.token);
check(cons.ok && sum === WALLET * BigInt(users.length), `conservation of money: wallets + vault + liquidation fees = ${usd(sum)} = ${usd(WALLET * BigInt(users.length))} test USDC minted`);

g.stop(); api.close(); docServer.close();
out(`\n## Transfer claim record\n\n\`\`\`json\n${JSON.stringify({ ...claim, document: { ...claim.document, file: path.relative(ROOT, claim.document.file) } }, null, 1)}\n\`\`\``);
out(`\n## Transaction signatures (${chain.log.length})\n\n| # | transaction | signature |\n|---|---|---|`);
chain.log.forEach((l, i) => out(`| ${i + 1} | ${l.label} | \`${l.sig}\` |`));
r.finish(`e2e-${CLUSTER}.md`);
