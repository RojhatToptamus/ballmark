// End-to-end run of one player market. Every step is a real transaction against the deployed Percolator core
// and LimitMatcher; every balance below is read back from on-chain accounts. The guardian service (follower
// oracle, keeper, transfer fixing) runs in this process together with its HTTP API.
//
//   pnpm localnet        (terminal 1)
//   pnpm test:e2e        (terminal 2)   → results/e2e-<cluster>.md
//
// Covers: market creation, the public API and the test faucet, opening auction, deposits, long/short through the
// order book, the on-chain oracle following trades, withdrawal with an open position, an official transfer fee from
// its assertion on UMA to the fixing on Solana (5 → 10) with liquidation and ADL, a false assertion that is disputed,
// the market continuing at the new price, closing, withdrawal, conservation of money, and the indexed history (mark,
// trades, events, account activity) against what the run did on-chain.
//
// The EVM side. On a local validator: anvil as a fork of Sepolia (tests/evm.ts), so UMA's Optimistic Oracle and the
// Wormhole core contract are the deployed ones; the challenge period is skipped by moving the fork's clock, UMA's
// vote is a mock, and the Wormhole message is signed by the local test guardian. Needs Foundry (anvil, and
// `cd evm && forge build`) and a Sepolia endpoint to fork from (EVM_FORK_URL; a public one by default).
// On devnet: Sepolia itself (EVM_RPC_URL, EVM_PRIVATE_KEY, TRANSFER_FEE_ORACLE), the real challenge period and the
// real Wormhole guardians; the dispute part is left out, because nobody can decide UMA's vote there.
//
// The API listens on GUARDIAN_HOST:GUARDIAN_PORT and the fixture document server on GUARDIAN_PORT + 1.
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { TxFailure } from "../src/sdk/errors.ts";
import { bootstrap } from "../src/deployment.ts";
import { Client, User } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, FAUCET, GUARDIAN, ORACLE, ROOT, RPC, IS_LOCAL } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle } from "../src/guardian/transfer-oracle.ts";
import { EvmOracle } from "../src/oracle/evm.ts";
import { deployTransferFeeOracle, SEPOLIA } from "../src/oracle/evm-deploy.ts";
import { deliverFee } from "../src/oracle/deliver.ts";
import { TestGuardian } from "../src/oracle/test-guardian.ts";
import { WormholescanSource, type VaaSource } from "../src/oracle/wormhole.ts";
import { parseFeed } from "../src/oracle/programs.ts";
import { Fork } from "./evm.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { startApi } from "../src/guardian/api.ts";
import type { Activity, BookSnapshot, FaucetCooldown, FaucetResult, Health, MarkHistory, MarketEvent, MarketState, MarketSummary, Page, PublicConfig, Trade, TradingAccounts, TransferClaimView } from "../src/sdk/api-types.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { Report, usd, Q, near, until } from "./harness.ts";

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
// The EVM side first: the market's feed is bound to the address of the TransferFeeOracle contract for good.
const BOND = 1_000_000_000n; // 1,000 test tokens (6 decimals)
let fork: Fork | null = null, evm: EvmOracle, vaas: VaaSource, fromBlock: number | null = ORACLE.evmFromBlock;
if (IS_LOCAL) {
  fork = await Fork.start();
  const contract = await deployTransferFeeOracle(fork.wallet(0), { ...SEPOLIA, bond: BOND, livenessSeconds: 7_200, consistencyLevel: 200 });
  evm = new EvmOracle(fork.rpc, contract.address, fork.wallet(1).privateKey);
  await fork.mint(evm.wallet.address, 10n * BOND);
  vaas = new TestGuardian({ provider: fork.provider, wormhole: SEPOLIA.wormholeCore, fromBlock: contract.block });
  fromBlock = contract.block;
  await new TestGuardian().init(chain, ORACLE.wormholeProgram);
} else {
  if (!ORACLE.evmRpc || !ORACLE.evmPrivateKey || !ORACLE.transferFeeOracle) throw new Error("off localnet this run needs EVM_RPC_URL, EVM_PRIVATE_KEY and TRANSFER_FEE_ORACLE (docs/ORACLE.md)");
  evm = new EvmOracle(ORACLE.evmRpc, ORACLE.transferFeeOracle, ORACLE.evmPrivateKey);
  vaas = new WormholescanSource(ORACLE.wormholescan);
}
const liveness = (await evm.info()).liveness;
out(`- TransferFeeOracle \`${evm.address}\` on ${fork ? "a local fork of Sepolia" : "Sepolia"}: bond ${(await evm.info()).bond / 1_000_000n} test tokens, challenge period ${liveness} s`);
const d = await bootstrap(chain, { player: { name: "Demo Player", club: "Test FC (fictional)", position: null, fictional: true }, placeholderPrice: 1_000_000n, say: () => {}, transferFeeOracle: evm.address });
const feedState = async () => parseFeed(await chain.data(d.oracle!.feed));
const c = new Client(chain, d);
out(`- core \`${d.percolator.toBase58()}\`, LimitMatcher \`${d.limitMatcher.toBase58()}\``);
out(`- market \`${d.market.toBase58()}\` (CreateMarket \`${d.signatures.createMarket}\`)`);
let mk = await c.market();
check(mk.imBps === 10_000n && mk.maxOi === 1n && mk.status === L.STATUS.ACTIVE, `market created 1x (imBps ${mk.imBps}) and closed (maxOi ${mk.maxOi}); placeholder price ${usd(mk.markPrice)}`);

const ADMIN_TOKEN = crypto.randomBytes(24).toString("hex");
const oracle = new UmaTransferOracle(DATA, d.market, { evm, vaas, emitterChain: d.oracle!.emitterChain, deliver: (vaa) => deliverFee(chain, d.oracle!, vaa), pollMs: 2_000, fromBlock, confirmations: fork ? 0 : ORACLE.evmConfirmations });
const g = new Guardian(chain, d, admin, oracle, DATA, (s) => console.log(s));
// every test wallet calls from 127.0.0.1, so the per-address faucet limit is lifted here
const api = startApi(g, { host: GUARDIAN.apiHost, port: GUARDIAN.apiPort, adminToken: ADMIN_TOKEN, publicRpc: RPC, faucet: new Faucet(chain, d, admin, DATA, g.store, { ...FAUCET, perIpPerHour: 1_000 }) });
g.start();
const API = `http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`;
const DOCS = `http://127.0.0.1:${GUARDIAN.apiPort + 1}`;
// The guardian downloads a document from a private address only on a local validator, so elsewhere it is uploaded.
const fixture = fs.readFileSync(path.join(ROOT, "fixtures", "sample-disclosure.txt"));
const document = CLUSTER === "localnet" ? { documentUrl: `${DOCS}/sample-disclosure.txt` } : { documentBase64: fixture.toString("base64"), documentContentType: "text/plain; charset=utf-8" };
const call = async (method: string, p: string, body?: unknown, adminAuth = false) => {
  const res = await fetch(API + p, { method, headers: { "content-type": "application/json", ...(adminAuth ? { "x-admin-token": ADMIN_TOKEN } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() as any };
};
// the fixture document is served over HTTP so that the oracle really downloads it
const docServer = http.createServer((_q, res) => { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); res.end(fs.readFileSync(path.join(ROOT, "fixtures", "sample-disclosure.txt"))); }).listen(GUARDIAN.apiPort + 1, "127.0.0.1");

// ------------------------------------------------------------------ 2. public API and test faucet
out("\n## 2. Public API and test faucet");
await until("guardian loop healthy", async () => ((await call("GET", "/health")).body as Health).ok);
const early = await call("POST", "/fixings", { player: "Demo Player", feeEur: "7000000", source: "TEST (fictional)", proposer: "test", ...document });
const earlyReview = await call("POST", `/fixings/${early.body.id}/review`, {}, true);
await call("POST", `/fixings/${early.body.id}/reject`, { note: "the market has not opened" }, true);
check(early.status === 201 && earlyReview.status === 409, `before the opening a transfer claim cannot be taken under review (HTTP ${earlyReview.status}: ${earlyReview.body.error})`);
const cfgRes = await call("GET", "/config"), pub = cfgRes.body as PublicConfig;
check(pub.market.address === d.market.toBase58() && pub.programs.percolator === d.percolator.toBase58() && pub.mint === d.mint.toBase58() && pub.vault === d.vault.toBase58()
  && pub.market.oracleAuthority === d.oracle!.oracleAuthority.toBase58() && pub.market.player.name === "Demo Player" && pub.market.params.imBps === 10_000 && pub.market.params.impactFeeBps === 10_000,
  `GET /config publishes the deployment's public keys and risk parameters (1x, impact fee ${pub.market.params.impactFeeBps} bps); the oracle authority is the oracle program's address ${pub.market.oracleAuthority}`);
const keyTry = await chain.simulate([L.updateOracle(d.percolator, { market: d.market, oracleAuth: admin.publicKey, price: 2_000_000n })]);
check(keyTry === 102, `UpdateOracle signed by the admin key is refused by the core (${keyTry} ${L.leanErrorName(keyTry ?? 0)}): no key can set the mark`);
let st = (await call("GET", "/state")).body as MarketState;
check(st.phase === "PRE_OPENING" && st.maxOi === "1", `GET /state: phase ${st.phase}, maxOi ${st.maxOi}`);
const visitor = Keypair.generate().publicKey;
const grant = await call("POST", "/faucet", { owner: visitor.toBase58() });
const visitorUsdc = await chain.tokenBalance(getAssociatedTokenAddressSync(d.mint, visitor)), visitorSol = BigInt(await chain.conn.getBalance(visitor, "confirmed"));
check(grant.status === 200 && (grant.body as FaucetResult).usdc === FAUCET.usdc.toString() && visitorUsdc === FAUCET.usdc && visitorSol === FAUCET.solLamports,
  `POST /faucet (test facility) gave a new wallet ${usd(visitorUsdc)} test USDC in its token account and ${Number(visitorSol) / LAMPORTS_PER_SOL} SOL`);
const again = await call("POST", "/faucet", { owner: visitor.toBase58() });
check(again.status === 429 && (again.body as FaucetCooldown).retryAfterSeconds > 0, `a second request inside the cooldown is refused (HTTP ${again.status}, retry after ${(again.body as FaucetCooldown).retryAfterSeconds} s)`);
const none = (await call("GET", `/accounts/${visitor.toBase58()}`)).body as TradingAccounts;
check(none.portfolio === null && none.book === null && none.usdcAccount === getAssociatedTokenAddressSync(d.mint, visitor).toBase58(), "GET /accounts: a new wallet has no trading accounts yet");

// ------------------------------------------------------------------ 3. users and deposits
out("\n## 3. Users and collateral deposits");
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
    catch (e) { if (!(e instanceof TxFailure)) throw e; continue; }
    const totals = new Map<string, bigint>();
    for (const u of users) { const v = await c.view(u.portfolio); totals.set(u.name, (await chain.tokenBalance(u.token)) + v.equity + v.pendingProfit); }
    const after = await c.market();
    if (after.lastOracleSlot === before.lastOracleSlot) return { mark: after.markPrice, totals };
  }
}
check((await c.view(alice.portfolio)).equity === Q(2000) && (await chain.tokenBalance(alice.token)) === Q(3000), "alice: 2,000 of her 5,000 test USDC are in the portfolio, 3,000 in the wallet");
const aliceAccounts = (await call("GET", `/accounts/${alice.kp.publicKey.toBase58()}`)).body as TradingAccounts;
check(aliceAccounts.portfolio === alice.portfolio.toBase58() && aliceAccounts.book === alice.book.toBase58(), "GET /accounts finds alice's portfolio and book");
/** Resolves after the guardian completed `n` more ticks, so that it had the chance to act on the current state. */
async function ticks(n: number) { for (let i = 0; i < n; i++) { const t = g.health.lastTickAt; await until("a guardian tick", async () => g.health.lastTickAt !== t, 60_000); } }
const codeOf = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { if (e instanceof TxFailure) return e.code ?? -1; throw e; } };

// ------------------------------------------------------------------ 4. opening auction
out("\n## 4. Opening auction");
check((await chain.simulate(await c.bilateralIxs(alice, bob, 0, Q(1)))) === 114, "before the opening the core rejects opening a position (114 oiLimitExceeded)");
await c.placeOrder(alice, { index: 0, side: "bid", price: Q(5.1), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
await c.placeOrder(bob, { index: 0, side: "ask", price: Q(4.9), qty: Q(200), flags: LM.FLAG.PRICE_IMPROVE });
check((await call("POST", "/admin/open")).status === 401, "an opening request without the admin token is rejected (HTTP 401)");
const opening = await call("POST", "/admin/open", {}, true);
mk = await c.market();
check(opening.status === 200 && mk.markPrice === Q(5) && mk.maxOi === Q(5000), `auction: bid 5.10 and ask 4.90 → mark ${usd(mk.markPrice)}; open-interest cap ${usd(mk.maxOi)} units (25,000 USDC / mark)`);
st = opening.body as MarketState;
check(st.phase === "OPEN" && st.band.low === "4850000" && st.band.high === "5150000", `the opening answers with the market state: phase ${st.phase}, trade band ${usd(BigInt(st.band.low))} – ${usd(BigInt(st.band.high))}`);

// ------------------------------------------------------------------ 5. long / short through the order book
out("\n## 5. Long and short through the order book");
await c.take(alice, bob, { side: "buy", qty: Q(200) });
await c.cancelAll(alice);
await c.placeOrder(carol, { index: 0, side: "ask", price: Q(5), qty: Q(100) });
await c.take(alice, carol, { side: "buy", qty: Q(100) });
let va = await c.view(alice.portfolio), vb = await c.view(bob.portfolio), vc = await c.view(carol.portfolio);
check(va.side === "long" && va.qty === Q(300) && vb.side === "short" && vb.qty === Q(200) && vc.qty === Q(100), `alice long ${usd(va.qty)}, bob short ${usd(vb.qty)}, carol short ${usd(vc.qty)} (at 5.00)`);
check(va.equity === Q(2000 - 3) && vb.equity === Q(3000 - 2) && vc.equity === Q(505 - 1), `opening fee 0.2%: alice ${usd(va.equity)}, bob ${usd(vb.equity)}, carol ${usd(vc.equity)}`);
check(va.initialMargin === Q(1500), `alice's initial margin is the full notional: ${usd(va.initialMargin)} (1x)`);

// ------------------------------------------------------------------ 6. order book + internal oracle
out("\n## 6. Order book and internal oracle");
await c.placeOrder(maker, { index: 0, side: "ask", price: Q(5.15), qty: Q(100) });
await c.placeOrder(maker, { index: 1, side: "bid", price: Q(4.85), qty: Q(100) });
const book = (await call("GET", "/book")).body as BookSnapshot;
check(book.orders.length === 2 && book.orders[0].side === "ask" && book.orders[0].price === "5150000" && book.orders[1].side === "bid" && book.orders[1].price === "4850000"
  && book.orders.every((o) => o.owner === maker.kp.publicKey.toBase58() && o.portfolio === maker.portfolio.toBase58()),
  `aggregated book (service view, highest price first): ${book.orders.map((o) => `${o.side} ${usd(BigInt(o.qty))} @ ${usd(BigInt(o.price))}`).join(", ")}`);
await c.take(dave, maker, { side: "buy", qty: Q(40), limitPrice: Q(5.15) });
mk = await c.market();
const prem0 = mk.premiumE6;
check(prem0 > 0n && mk.markPrice === Q(5), `dave bought 40 units at 5.15: mark still ${usd(mk.markPrice)}, trade premium ${Number(prem0) / 1e4}%`);
const aliceBefore = await total(alice);
await until("follower crank moves the mark", async () => (await c.market()).markPrice > Q(5));
await until("keeper refreshes alice", async () => (await c.view(alice.portfolio)).lastRefreshSlot > 0n && (await c.view(alice.portfolio)).equity > Q(1997));
const s1 = await snapshot();
const mark1 = s1.mark;
mk = await c.market();
check(mark1 > Q(5) && mk.premiumE6 < prem0, `the on-chain oracle followed the trade premium: a crank moved the mark to ${usd(mark1)}; remaining premium ${Number(mk.premiumE6) / 1e4}%`);
check(near(s1.totals.get("alice")! - aliceBefore, (Q(300) * (mark1 - Q(5))) / E6, 5n), `alice's on-chain profit = 300 × (${usd(mark1)} − 5) = ${usd((Q(300) * (mark1 - Q(5))) / E6)} · actual: ${usd(s1.totals.get("alice")! - aliceBefore)}`);
await table("After trading");

// ------------------------------------------------------------------ 7. withdrawal with an open position
out("\n## 7. Withdrawal with an open position");
va = await c.view(alice.portfolio);
check((await chain.simulate(await c.withdrawIxs(alice, va.withdrawable + Q(5)))) === 107, `alice cannot withdraw more than the withdrawable amount (${usd(va.withdrawable)}) (107 insufficientMargin)`);
const w0 = await chain.tokenBalance(alice.token);
await c.withdraw(alice, Q(100));
check((await chain.tokenBalance(alice.token)) === w0 + Q(100), "alice withdrew 100 USDC to her wallet");

// ------------------------------------------------------------------ 8. official transfer fixing
out("\n## 8. Official transfer fixing: fee EUR 10,000,000 (mark 5 → 10)");
const F = 10_000_000n;
const proposal = await call("POST", "/fixings", { player: "Demo Player", feeEur: F.toString(), source: "TEST (fictional disclosure)", proposer: "erin", ...document });
const claimRes = proposal.body as TransferClaimView, id = claimRes.id;
check(proposal.status === 201 && claimRes.status === "PROPOSED" && claimRes.document.bytes > 0 && !("file" in claimRes.document) && claimRes.execution === null,
  `proposal stored (${id}); document downloaded: ${claimRes.document.bytes} bytes, SHA-256 ${claimRes.document.sha256.slice(0, 16)}…; the stored file path is not published`);
await ticks(3);
mk = await c.market();
check(mk.maxOi !== 1n && mk.markPrice < Q(5.01) && oracle.get(id)!.status === "PROPOSED", "a proposal alone changes nothing: after 3 guardian ticks the mark and the cap are unchanged, status PROPOSED");
check((await call("POST", `/fixings/${id}/approve`, {}, true)).status === 409, "nobody can approve a fee: POST /fixings/:id/approve is refused (HTTP 409); UMA decides");
check((await call("POST", `/fixings/${id}/review`, {})).status === 401, "a non-admin cannot have the guardian submit the proposal (HTTP 401)");
const reviewed = (await call("POST", `/fixings/${id}/review`, { note: "document checked; submitting to UMA" }, true)).body as TransferClaimView;
const onUma = await evm.assertion(reviewed.uma?.assertionId ?? "0x");
check(reviewed.status === "UNDER_REVIEW" && onUma !== null && onUma.feeEur === F && onUma.market.equals(d.market.toBuffer()) && !onUma.resolved && reviewed.uma!.challengeEndsAt === onUma.expiresAt,
  `the administrator takes the proposal under review: the guardian asserts it on UMA with its bond (assertion ${reviewed.uma?.assertionId.slice(0, 18)}…); the challenge period ends ${new Date((reviewed.uma?.challengeEndsAt ?? 0) * 1000).toISOString()}`);
out("\nDuring the challenge period nothing has reached Solana. The market is open and prices itself:\n");
await ticks(3);
mk = await c.market();
let feed = await feedState();
st = (await call("GET", "/state")).body as MarketState;
check(mk.maxOi !== 1n && feed.fixings === 0n && !feed.active && st.phase === "OPEN" && st.activeClaimId === id, `the open-interest cap is unchanged (${usd(mk.maxOi)} units), the feed holds no verified fee, phase ${st.phase} with the claim named as the active one`);
const openDuring = await chain.simulate(await c.takeIxs(dave, maker, { side: "buy", qty: Q(10), limitPrice: Q(5.2) }));
check(openDuring === null, `opening a new position: ${openDuring === null ? "accepted" : `rejected (${openDuring})`}`);
check((await codeOf(c.bilateral(dave, maker, 1, Q(10)))) === null, "mutual close at the mark (dave and maker, 10 units): accepted");
await c.placeOrder(dave, { index: 0, side: "ask", price: (await c.market()).markPrice, qty: Q(10) });
const handoff = await codeOf(c.take(erin, dave, { side: "buy", qty: Q(10) }));
check(handoff === null, `hand-off (dave sells 10 units of his long to erin at the mark): ${handoff === null ? "accepted" : `rejected (${handoff} ${L.leanErrorName(handoff)})`}`);
vb = await c.view(bob.portfolio);
const bobFree = vb.withdrawable;
const wd = await codeOf(c.withdraw(bob, Q(1500)));
check(wd === null, `the side about to lose (bob, short) withdraws 1,500 USDC of free collateral (withdrawable ${usd(bobFree)}): ${wd === null ? "accepted — cannot be prevented" : `rejected (${wd})`}`);

if (fork) {
  out("\nA false assertion, made on the contract directly by somebody else, and disputed:\n");
  const liar = new EvmOracle(fork.rpc, evm.address, fork.wallet(2).privateKey), disputer = new EvmOracle(fork.rpc, evm.address, fork.wallet(3).privateKey);
  await fork.mint(liar.wallet.address, BOND); await fork.mint(disputer.wallet.address, BOND);
  const vote = await fork.mockVote();
  const bal = async (o: EvmOracle) => (await (await o.info()).token.balanceOf(o.wallet.address)) as bigint;
  const lie = await liar.assert(d.market, 50_000_000n, "Demo Player", "https://example.org/not-a-disclosure");
  await until("the guardian finds the assertion", async () => oracle.byAssertion(lie.assertionId) !== undefined);
  await disputer.dispute(lie.assertionId);
  await until("the guardian sees the dispute", async () => oracle.byAssertion(lie.assertionId)!.uma!.disputed);
  check(oracle.byAssertion(lie.assertionId)!.status === "UNDER_REVIEW" && !(await evm.settle(lie.assertionId)), `an assertion of EUR 50,000,000 by ${liar.wallet.address.slice(0, 10)}… appears as a claim; ${disputer.wallet.address.slice(0, 10)}… disputes it with an equal bond; it cannot be settled before UMA's vote`);
  await (await vote.decideLast(false)).wait();
  await until("the false claim is rejected", async () => oracle.byAssertion(lie.assertionId)!.status === "REJECTED");
  feed = await feedState();
  check((await bal(liar)) === 0n && (await bal(disputer)) === BOND + BOND / 2n && feed.fixings === 0n, `UMA's vote (a mock on the fork) says false: the claim is REJECTED, the liar lost its bond, the disputer holds ${(await bal(disputer)) / 1_000_000n} (its bond back and half of the liar's; UMA keeps the other half); nothing reached Solana`);
}
await table("Before the challenge period ends");
const s2 = await snapshot();
const pre = s2.totals, markPre = s2.mark;
const qtyPre = { alice: (await c.view(alice.portfolio)).qty };

out("\nThe challenge period ends without a dispute of the true assertion:\n");
if (fork) await fork.advance(liveness + 1);
await until("the guardian closes the market for the walk", async () => (await c.market()).maxOi === 1n, (liveness + 1_800) * 1000);
const closedTry = await chain.simulate(await c.takeIxs(dave, maker, { side: "buy", qty: Q(10), limitPrice: (await c.market()).markPrice * 103n / 100n }));
feed = await feedState();
const carrying = oracle.get(id)!;
check(feed.price === F && feed.assertionId === reviewed.uma!.assertionId && carrying.uma!.wormholeSequence !== null && carrying.uma!.delivered,
  `the guardian settled the assertion on UMA, published the fee to Wormhole (sequence ${carrying.uma!.wormholeSequence}) and brought the signed message to Solana: the feed holds ${usd(feed.price)} for assertion ${feed.assertionId?.slice(0, 18)}…`);
check(closedTry === 114, `during the walk the market is closed to new positions: opening one is rejected by the core (${closedTry})`);
await until("carry to F", async () => oracle.get(id)!.status === "DONE", 900_000);
mk = await c.market();
const claim = oracle.get(id)!;
// Premium left over from earlier trades keeps moving the mark after the carry, so compare against the
// guardian's record of the carry and a consistent post-fixing reading rather than against F exactly.
const events = () => g.store.events({ limit: 500 }).items;
const reachedF = events().some((e) => e.type === "fixing" && e.claimId === id && e.status === "DONE");
const s3 = await snapshot();
const markPost = s3.mark;
check(reachedF && markPost >= F && markPost - F < F / 1000n && mk.status === L.STATUS.ACTIVE, `mark ${usd(markPre)} → ${usd(F)} in ${claim.execution?.steps} oracle updates (now ${usd(markPost)}); the market is open and positions were not closed`);
check(near(mk.maxOi, Q(2500), Q(2.5)), `open-interest cap restored for the new mark: ${usd(mk.maxOi)} units`);
await until("the indexer records the liquidation", async () => events().some((e) => e.type === "liquidation"));
const liq = events().filter((e) => e.type === "liquidation");
vc = await c.view(carol.portfolio);
check(liq.length === 1 && liq[0].type === "liquidation" && liq[0].portfolio === carol.portfolio.toBase58() && vc.side === "flat", `carol (short with minimum collateral) was liquidated on the way: ${liq[0]?.message}`);
const liqMark = liq[0]?.type === "liquidation" ? BigInt(liq[0].markPrice) : 0n;
vb = await c.view(bob.portfolio);
check(vb.side === "short" && vb.qty === Q(200), `bob (short with enough collateral) stayed open: short ${usd(vb.qty)}`);
check(near(s3.totals.get("bob")! - pre.get("bob")!, -(Q(200) * (markPost - markPre)) / E6, 100n), `bob's loss = 200 × (${usd(markPost)} − ${usd(markPre)}) = ${usd((Q(200) * (markPost - markPre)) / E6)} · actual: ${usd(pre.get("bob")! - s3.totals.get("bob")!)}`);
va = await c.view(alice.portfolio);
// ADL: carol's 100 units are removed from 330 short; every long shrinks by the same ratio
const keep = (q: bigint) => (q * Q(230)) / Q(330);
check(near(va.qty, keep(qtyPre.alice), 10n), `ADL: longs shrank to 230/330 — alice ${usd(qtyPre.alice)} → ${usd(va.qty)} (expected ${usd(keep(qtyPre.alice))})`);
const aliceAfterAdl = va.qty;
const expAlice = (qtyPre.alice * (liqMark - markPre)) / E6 + (keep(qtyPre.alice) * (markPost - liqMark)) / E6;
const gotAlice = s3.totals.get("alice")! - pre.get("alice")!;
check(near(gotAlice, expAlice, expAlice / 200n), `alice's profit = 300 × (${usd(liqMark)} − ${usd(markPre)}) + ${usd(keep(qtyPre.alice))} × (${usd(markPost)} − ${usd(liqMark)}) = ${usd(expAlice)} · actual: ${usd(gotAlice)} (full payment would be ${usd((qtyPre.alice * (markPost - markPre)) / E6)})`);
let cons = await c.conservation();
check(cons.ok && !L.deficitMode(await chain.data(d.market)), `vault balanced: ${usd(cons.vault)} = capital ${usd(cons.capital)} + pool ${usd(cons.residual)} + protocol ${usd(cons.surplus)}; no deficit`);
await table("After the fixing");

// ------------------------------------------------------------------ 9. the market continues at F
out("\n## 9. The market continues at the new price");
await c.cancelAll(maker);
await c.placeOrder(maker, { index: 0, side: "ask", price: Q(10), qty: Q(20) });
const cont = await codeOf(c.take(erin, maker, { side: "buy", qty: Q(5), limitPrice: Q(10) }));
check(cont === null, `erin bought 5 more units at 10.00: ${cont === null ? "accepted" : `rejected (${cont} ${L.leanErrorName(cont)})`}`);

// ------------------------------------------------------------------ 10. close and withdraw
out("\n## 10. Closing and withdrawal");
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

// ------------------------------------------------------------------ 11. indexed history
out("\n## 11. Indexed history");
const endSlot = Number(await chain.slot());
await until("the indexer catches up", async () => (g.indexer.health.lastSlot ?? 0) >= endSlot);
const points = ((await call("GET", "/history/mark?limit=5000")).body as MarkHistory).points, kind = (k: string) => points.filter((p) => p.kind === k);
check(kind("opening").length === 1 && kind("opening")[0].price === "5000000" && kind("carry").length === claim.execution?.steps && kind("carry").at(-1)?.price === F.toString()
  && kind("follow").length > 0 && kind("unknown").length === 0 && points.every((p, i) => i === 0 || p.slot > points[i - 1].slot),
  `mark history: the opening at 5, ${kind("follow").length} follower and ${kind("heartbeat").length} heartbeat updates, ${kind("carry").length} carry steps ending at ${usd(F)}; every point is a confirmed update by the on-chain oracle`);
const trades = ((await call("GET", "/history/trades?limit=100")).body as Page<Trade>).items;
// the first fill between two users (the list is newest first; the bilateral closes later repeat the same pairs)
const tradeOf = (taker: User, maker: User) => trades.filter((t) => t.taker.owner === taker.kp.publicKey.toBase58() && t.maker.owner === maker.kp.publicKey.toBase58()).at(-1);
const t1 = tradeOf(alice, bob), t3 = tradeOf(dave, maker);
check(trades.length === 7 && t1?.qty === Q(200).toString() && t1.price === "5000000" && t1.fees?.trade === Q(2).toString() && t1.fees.impact === "0"
  && t3?.qty === Q(40).toString() && t3.price === "5150000" && t3.fees === null,
  `trade history: ${trades.length} fills (5 through the books, 2 bilateral closes); alice's 200 at 5.00 with fee 2.00 and no impact fee; dave's 40 at 5.15 with fees unknown to the indexer (he paid the spread, so an impact fee applies)`);
const ev = ((await call("GET", "/events?limit=500")).body as Page<MarketEvent>).items, adl = ev.find((e) => e.type === "adl");
const statuses = ev.filter((e) => e.type === "fixing" && e.claimId === id).map((e) => (e.type === "fixing" ? e.status : "")).reverse().join(" → ");
check(ev.some((e) => e.type === "market_opened") && ev.some((e) => e.type === "oi_cap_changed" && e.maxOi === "1") && adl?.type === "adl" && adl.side === "long"
  && statuses === "PROPOSED → UNDER_REVIEW → APPROVED → CARRYING → DONE",
  `market events: opening, open-interest cap changes, fixing ${statuses}, liquidation, and ADL: "${adl?.message}"`);
const activityOf = async (u: User) => ((await call("GET", `/accounts/${u.kp.publicKey.toBase58()}/activity?limit=200`)).body as Page<Activity>).items;
const [carolAct, aliceAct] = [await activityOf(carol), await activityOf(alice)], aliceAdl = aliceAct.find((a) => a.type === "adl");
check(carolAct.some((a) => a.type === "liquidation" && BigInt(a.fee) > 0n) && carolAct.some((a) => a.type === "deposit" && a.amount === Q(505).toString()) && carolAct.some((a) => a.type === "account_created"),
  "carol's activity: account created, deposit 505, liquidation with its fee");
check(aliceAdl?.type === "adl" && aliceAdl.qtyBefore === qtyPre.alice.toString() && aliceAdl.qtyAfter === aliceAfterAdl.toString() && aliceAct.filter((a) => a.type === "withdraw").length === 2
  && aliceAct.some((a) => a.type === "order_placed") && aliceAct.some((a) => a.type === "order_cancelled") && aliceAct.some((a) => a.type === "trade" && a.role === "taker"),
  `alice's activity: orders, trades, two withdrawals, and ADL ${usd(qtyPre.alice)} → ${usd(aliceAfterAdl)} units without a transaction of her own`);
const visitorAct = ((await call("GET", `/accounts/${visitor.toBase58()}/activity`)).body as Page<Activity>).items;
check(visitorAct.length === 1 && visitorAct[0].type === "faucet" && visitorAct[0].usdc === FAUCET.usdc.toString(), "the faucet grant appears in the visitor's activity");
const [summary] = (await call("GET", "/markets")).body as MarketSummary[];
const allTrades = ((await call("GET", "/history/trades?limit=500")).body as Page<Trade>).items;
const volume = allTrades.reduce((s, t) => s + BigInt(t.qty) * BigInt(t.price), 0n) / 1_000_000n;
check(summary?.address === d.market.toBase58() && summary.trades24h === allTrades.length && summary.volume24hUsdc === volume.toString()
  && summary.opening?.price === "5000000" && summary.mark24hAgo === null && summary.indexedSince !== null && summary.indexedSince <= Math.floor(Date.parse(d.createdAt) / 1000)
  && summary.mark24h !== null && summary.mark24h[0]?.p === "5000000" && summary.mark24h.length >= 2 && summary.mark24h.length <= 48 && summary.mark24h.every((q, i, a) => i === 0 || q.t >= a[i - 1].t),
  `GET /markets: ${summary?.trades24h} trades and ${usd(BigInt(summary?.volume24hUsdc ?? "0"))} test USDC volume in 24 h, the sum of the indexed trades; opening at 5; no mark 24 h ago (the market is younger); history indexed from its creation; mark series of ${summary?.mark24h?.length} points from the opening at 5 to ${usd(BigInt(summary?.mark24h?.at(-1)?.p ?? "0"))}`);

g.stop(); api.close(); docServer.close(); fork?.stop();
out(`\n## Transfer claim record\n\n\`\`\`json\n${JSON.stringify({ ...claim, document: { ...claim.document, file: path.relative(ROOT, claim.document.file) } }, null, 1)}\n\`\`\``);
out(`\n## Transaction signatures (${chain.log.length})\n\n| # | transaction | signature |\n|---|---|---|`);
chain.log.forEach((l, i) => out(`| ${i + 1} | ${l.label} | \`${l.sig}\` |`));
r.finish(`e2e-${CLUSTER}.md`);
