// Regression test of the patched programs, in LiteSVM (tests/lite-chain.ts): the administrative roles (kept and removed), the
// oracle-authority rotation, both native liquidation modes at the maintenance margin, the price-impact fee, the
// LimitMatcher ownership check, and what maxOi = 1 still allows. Every step is a real transaction or a simulation of
// one; every number is read from chain.
//
//   pnpm test:programs      → results/programs-localnet.md   (no validator needed)
import { Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { loadAdminKeypair } from "../src/chain.ts";
import { LiteChain } from "./lite-chain.ts";
import { bootstrap, type Deployment } from "../src/deployment.ts";
import { Client, type User } from "../src/client.ts";
import { ADMIN_KEYPAIR, CLUSTER, E6, IS_LOCAL, marketParams } from "../src/config.ts";
import * as L from "../src/percolator/index.ts";
import { LM } from "../src/percolator/index.ts";
import { simulate } from "../src/sdk/transactions.ts";
import { TxFailure } from "../src/sdk/errors.ts";
import { Report, usd, Q } from "./harness.ts";

if (!IS_LOCAL) throw new Error("this test runs in LiteSVM; set SOLANA_CLUSTER=localnet");
const r = new Report();
const out = (s: string) => r.out(s), check = (ok: boolean, msg: string) => r.check(ok, msg);
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new LiteChain(admin);
out(`# Program regression — ${CLUSTER} — ${new Date().toISOString()}\n`);

/** Simulated outcome: null when the transaction would succeed, else the custom error code or the runtime error. */
async function outcome(ixs: TransactionInstruction[]): Promise<number | string | null> {
  const s = await simulate(chain.conn, admin.publicKey, ixs);
  return s.failure ? s.failure.code ?? s.failure.runtimeError ?? "failed" : null;
}
/** Simulated logs, to tell which program failed. */
const logsOf = async (ixs: TransactionInstruction[]) => (await simulate(chain.conn, admin.publicKey, ixs)).failure?.logs ?? [];
const named = (x: number | string | null) => (x === null ? "accepted" : typeof x === "number" ? `rejected ${x} ${L.leanErrorName(x)}` : `rejected (${x})`);
async function sent(label: string, ixs: TransactionInstruction[], signers: Keypair[] = []): Promise<number | string | null> {
  try { await chain.send(label, ixs, signers); return null; }
  catch (e) { if (!(e instanceof TxFailure)) throw e; return e.code ?? e.runtimeError ?? e.kind; }
}
async function market(name: string): Promise<{ d: Deployment; c: Client }> {
  const d = await bootstrap(chain, { player: { name, club: null, position: null, fictional: true }, placeholderPrice: Q(5), say: () => {}, keyOracle: true }); // the oracle authority is a key this test holds
  return { d, c: new Client(chain, d) };
}
/** UpdateMarketAuth (op 3) signed by `signer`, with role byte `role` and optional payload and third account. */
function auth(d: Deployment, role: number, payload: Buffer = Buffer.alloc(0), third?: PublicKey, signer = admin.publicKey) {
  const keys = [{ pubkey: d.market, isSigner: false, isWritable: true }, { pubkey: signer, isSigner: true, isWritable: false }];
  if (third) keys.push({ pubkey: third, isSigner: false, isWritable: false });
  return new TransactionInstruction({ programId: d.percolator, keys, data: Buffer.concat([Buffer.from([3, role]), payload]) });
}
const u64 = (...xs: bigint[]) => { const b = Buffer.alloc(8 * xs.length); xs.forEach((x, i) => b.writeBigUInt64LE(x, 8 * i)); return b; };
const oracleStep = async (d: Deployment, c: Client, price: bigint, key = d.testOracleKey!) => {
  const mk = await c.market();
  while ((await chain.slot()) < mk.lastOracleSlot + 2n) await chain.waitSlots(1);
  return sent("UpdateOracle", [L.updateOracle(d.percolator, { market: d.market, oracleAuth: key.publicKey, price })], [key]);
};

// ------------------------------------------------------------------ 1. administrative roles
out("## 1. Administrative roles of UpdateMarketAuth\n");
const A = await market("Program regression A (fictional)");
let mk = await A.c.market();
check(mk.maxOi === 1n && mk.maxInsDrawBps === 10_000n, `market created closed (maxOi ${mk.maxOi}) with the impact rate ${mk.maxInsDrawBps} bps`);
const a1 = await A.c.createUser("a1", Q(10_000)), a2 = await A.c.createUser("a2", Q(10_000));
for (const u of [a1, a2]) await A.c.deposit(u, Q(5_000));
check((await sent("dust open", await A.c.bilateralIxs(a1, a2, 0, 1n), [a1.kp, a2.kp])) === null,
  "maxOi = 1 is not a complete halt: an empty market accepts a position of 1 raw unit (0.000001 units)");
check((await outcome(await A.c.bilateralIxs(a1, a2, 0, 1n))) === 114, "a second raw unit is rejected (114 oiLimitExceeded)");
check((await sent("close the dust", await A.c.bilateralIxs(a1, a2, 1, 1n), [a1.kp, a2.kp])) === null && (await A.c.market()).oiLong === 0n,
  "maxOi = 1 does not block a close: the dust position closes (trade mode 1)");

check((await sent("SetMaxOi (role 3, 10 bytes)", [auth(A.d, 3, u64(Q(100_000)))])) === null && (await A.c.market()).maxOi === Q(100_000),
  "role 3 with the 10-byte payload sets maxOi (kept: C4a)");
const block = u64(Q(50_000), 10_000n, 2_000n, 100n, 1_000n, 300n, Q(1), 9_000n, 750n);
const r74 = await outcome([auth(A.d, 3, block)]);
check(r74 === "InvalidInstructionData", `role 3 with the removed 74-byte risk-parameter block: ${named(r74)} (removed: C4b)`);
const r11 = await outcome([auth(A.d, 3, Buffer.concat([u64(Q(50_000)), Buffer.alloc(1)]))]);
check(r11 === "InvalidInstructionData", `role 3 must be exactly 10 bytes: 11 bytes are ${named(r11)}`);
const r4 = await outcome([auth(A.d, 4, u64(5_000n))]);
check(r4 === 103, `role 4, the removed SetImpact: ${named(r4)} (removed: C5b)`);
const stranger = Keypair.generate().publicKey;
for (const role of [5, 255]) {
  const x = await outcome([auth(A.d, role, Buffer.alloc(0), stranger)]);
  check(x === 103, `role ${role} with a third account: ${named(x)} (upstream rotates the oracle for every role other than 0)`);
}
const r2 = await outcome([auth(A.d, 2)]);
check(r2 === 101, `role 2, Reopen, on an Active market: ${named(r2)}`);
const outsider = Keypair.generate();
const rOut = await outcome([auth(A.d, 3, u64(Q(1)), undefined, outsider.publicKey)]);
check(rOut === 102, `SetMaxOi signed by someone other than the market admin: ${named(rOut)}`);

out("\n### Oracle-authority rotation (role 1)\n");
const newOracle = Keypair.generate();
check((await sent("rotate oracleAuth (role 1)", [auth(A.d, 1, Buffer.alloc(0), newOracle.publicKey)])) === null && (await A.c.market()).oracleAuth.equals(newOracle.publicKey),
  "role 1 rotates the oracle authority to a new key");
mk = await A.c.market();
while ((await chain.slot()) <= mk.lastOracleSlot) await chain.waitSlots(1);
const oldKey = await outcome([L.updateOracle(A.d.percolator, { market: A.d.market, oracleAuth: A.d.testOracleKey!.publicKey, price: Q(5) })]);
check(oldKey === 102, `UpdateOracle signed by the previous oracle key: ${named(oldKey)}`);
check((await oracleStep(A.d, A.c, Q(5.01), newOracle)) === null && (await A.c.market()).markPrice === Q(5.01), "UpdateOracle signed by the new key moves the mark to 5.01");
check((await sent("rotate oracleAuth back (role 1)", [auth(A.d, 1, Buffer.alloc(0), A.d.testOracleKey!.publicKey)])) === null, "role 1 rotates it back");

out("\n### Wind-down by a stranger (C1)\n");
const quick = await chain.newAccount(A.d.percolator, L.MARKET_SIZE, "create a second market account");
await chain.send("CreateMarket with maxStaleness = 1", [L.createMarket(A.d.percolator, { dex: A.d.dex, market: quick, mint: A.d.mint, oracleAuth: A.d.testOracleKey!.publicKey,
  creator: admin.publicKey, creatorToken: A.d.feeVault, feeVault: A.d.feeVault, params: { ...marketParams(Q(5)), maxStaleness: 1n } })]);
const quickMk = L.parseMarket(await chain.data(quick));
await chain.waitUntilSlot(quickMk.lastOracleSlot + 4n);
const windDown = (caller: PublicKey) => L.startWindDown(A.d.percolator, { market: quick, caller });
const wStranger = await outcome([windDown(Keypair.generate().publicKey)]), wAdmin = await outcome([windDown(admin.publicKey)]);
check(wStranger === 105 && wAdmin === null, `oracle silent for 3 slots, maxStaleness 1: a stranger's StartWindDown is ${named(wStranger)} (it needs 6,480,000 more slots), the admin's is ${named(wAdmin)}`);

// ------------------------------------------------------------------ 2. LimitMatcher ownership
out("\n## 2. LimitMatcher: only the book owner's portfolio can fill the book's orders\n");
const victim = await A.c.createUser("victim", Q(10_000)), attacker = await A.c.createUser("attacker", Q(10_000)), taker = await A.c.createUser("taker", Q(10_000));
for (const u of [victim, attacker, taker]) await A.c.deposit(u, Q(5_000));
await oracleStep(A.d, A.c, Q(5));
await A.c.placeOrder(victim, { side: "ask", price: Q(5), qty: Q(10), index: 0 });
const a2pf = await chain.newAccount(A.d.percolator, L.PORTFOLIO_SIZE, "attacker: second portfolio account");
await chain.send("attacker: InitPortfolio", [L.initPortfolio(A.d.percolator, { dex: A.d.dex, portfolio: a2pf, owner: attacker.kp.publicKey })], [attacker.kp]);
await chain.send("attacker: deposit", [L.depositCollateral(A.d.percolator, A.c.cfg, { portfolio: a2pf, depositor: attacker.kp.publicKey, sourceToken: attacker.token, amount: Q(5_000) })], [attacker.kp]);
await chain.send("attacker: bind to the victim's book", [L.setPortfolioMatcher(A.d.percolator, { portfolio: a2pf, owner: attacker.kp.publicKey, matcherCtx: victim.book })], [attacker.kp]);
const take = (u: User, lp: PublicKey) => L.tradeWithMatcher(A.d.percolator, {
  dex: A.d.dex, takerPortfolio: u.portfolio, taker: u.kp.publicKey, lpPortfolio: lp, matcherProgram: A.d.limitMatcher, matcherCtx: victim.book,
  legs: [{ market: A.d.market, mode: 4, takerIsLong: true, maxQty: Q(10), limitPrice: Q(5) }], extraAccounts: [LM.SYSVAR_INSTRUCTIONS],
});
const remaining = async () => LM.parseBook(await chain.data(victim.book)).orders.find((o) => o.slot === 0)?.remainingQty ?? 0n;
const attack = await outcome([take(attacker, a2pf)]);
const lmFailed = (await logsOf([take(attacker, a2pf)])).some((l) => l.includes(`Program ${A.d.limitMatcher.toBase58()} failed: custom program error: 0x6f`));
check(attack === 111 && lmFailed && (await remaining()) === Q(10), `a portfolio bound to someone else's book cannot fill it: the LimitMatcher fails with ${named(attack)}; the order keeps 10 units`);
check((await sent("taker fills the victim's order", [take(taker, victim.portfolio)], [taker.kp])) === null && (await remaining()) === 0n && (await A.c.view(victim.portfolio)).side === "short",
  "with the owner's own portfolio as LP the same fill works: the victim is now short 10");

// ------------------------------------------------------------------ 3. liquidation modes
out("\n## 3. Both liquidation modes at the maintenance margin\n");
const B = await market("Program regression B (fictional)");
await sent("SetMaxOi", [auth(B.d, 3, u64(Q(100_000)))]);
const alice = await B.c.createUser("alice", Q(10_000)), bob = await B.c.createUser("bob", Q(10_000)), dan = await B.c.createUser("dan", Q(10_000)), carol = await B.c.createUser("carol", Q(50_000));
await B.c.deposit(alice, Q(5_000)); await B.c.deposit(bob, Q(1_002)); await B.c.deposit(dan, Q(1_002)); await B.c.deposit(carol, Q(20_000));
await B.c.bilateral(alice, bob, 0, Q(200)); await B.c.bilateral(alice, dan, 0, Q(200));
out("alice long 400; bob and dan short 200 each with equity equal to their initial margin (1,000) at 5.00. The oracle rises 3% per update.\n");
const liq = (u: User, mode: 0 | 1) => L.liquidate(B.d.percolator, B.c.cfg, { market: B.d.market, portfolio: u.portfolio, liquidatorToken: B.d.keeperToken, mode,
  ...(mode === 1 ? { liqPortfolio: carol.portfolio, liqOwner: carol.kp.publicKey } : {}) });
let step = 0, first: { step: number; mark: bigint } | null = null, before: [number | string | null, number | string | null] = [null, null];
while (!first && step < 30) {
  step++;
  const m0 = (await B.c.market()).markPrice;
  await oracleStep(B.d, B.c, m0 + (m0 * 300n) / 10_000n);
  for (const u of [bob, dan, alice]) await sent("RefreshLeg", [B.c.refreshIx(u.portfolio)]);
  const res: [number | string | null, number | string | null] = [await outcome([liq(bob, 0)]), await outcome([liq(bob, 1)])];
  if (res[0] === null || res[1] === null) first = { step, mark: (await B.c.market()).markPrice };
  else before = res;
}
check(first !== null && before[0] === 116 && before[1] === 116, `one step earlier both modes were rejected (116 positionHealthy)`);
const m = first!.mark, eq = Q(1_000) - (200n * (m - Q(5))), mm = (200n * m * 2_000n) / 10_000n;
check((await outcome([liq(bob, 0)])) === null && (await outcome([liq(bob, 1)])) === null && eq < mm && eq + (200n * m * 3n / 100n) >= mm,
  `at step ${first!.step}, mark ${usd(m)}, both modes are allowed for the first time: equity ${usd(eq)} < maintenance margin ${usd(mm)} (no half-margin band)`);
let fees = await chain.tokenBalance(B.d.keeperToken), mk0 = await B.c.market();
check((await sent("Liquidate mode 1 (carol takes bob over)", [liq(bob, 1)], [carol.kp])) === null, "mode 1: carol takes bob's position over");
let mk1 = await B.c.market(), vb = await B.c.view(bob.portfolio), vc = await B.c.view(carol.portfolio);
check(vb.side === "flat" && vc.side === "short" && vc.qty === Q(200) && mk1.oiShort === mk0.oiShort && mk1.oiLong === mk0.oiLong,
  `after the takeover bob is flat, carol is short ${usd(vc.qty)}, and the open interest is unchanged (${usd(mk1.oiLong)} each side)`);
const fee1 = (await chain.tokenBalance(B.d.keeperToken)) - fees;
check(fee1 > 0n && fee1 <= (200n * m) / 100n + 1n, `liquidation fee ${usd(fee1)} paid to the liquidator's token account (at most 1% of the notional)`);
fees = await chain.tokenBalance(B.d.keeperToken);
check((await sent("Liquidate mode 0 (dan, auto-deleveraging)", [liq(dan, 0)])) === null, "mode 0: dan's position is closed at the mark");
const mk2 = await B.c.market(), va = await B.c.view(alice.portfolio), vd = await B.c.view(dan.portfolio);
check(vd.side === "flat" && mk2.oiShort === mk1.oiShort - Q(200) && mk2.oiLong === mk1.oiLong - Q(200) && va.qty >= Q(200) - 1n && va.qty <= Q(200),
  `after mode 0 dan is flat and the long side shrank by 200 to ${usd(mk2.oiLong)}: alice keeps ${usd(va.qty)} (auto-deleveraging)`);
check((await chain.tokenBalance(B.d.keeperToken)) > fees, "mode 0 also paid its liquidation fee");
check((await B.c.conservation()).ok, "vault balanced after both liquidations");

// ------------------------------------------------------------------ 4. price-impact fee
out("\n## 4. Price-impact fee (C5a) at the current rate of 10,000 bps\n");
const C = await market("Program regression C (fictional)");
await sent("SetMaxOi", [auth(C.d, 3, u64(Q(100_000)))]);
const al = await C.c.createUser("alice", Q(10_000)), bo = await C.c.createUser("bob", Q(10_000)), gi = await C.c.createUser("gina", Q(10_000)),
  er = await C.c.createUser("erin", Q(10_000)), fr = await C.c.createUser("frank", Q(10_000));
for (const u of [al, bo, gi, er, fr]) await C.c.deposit(u, Q(5_000));
await C.c.bilateral(al, bo, 0, Q(300));
const Z = 0n, abs = (x: bigint) => (x < 0n ? -x : x), ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
/** The program's rule (updatePremiumEwma, chargeImpactFee): growth of |premium| × open-interest notional × rate. */
function impactFee(premBefore: bigint, premAfter: bigint, oiRef: bigint, mark: bigint, bps: bigint): bigint {
  const same = (premBefore >= Z) === (premAfter >= Z);
  const grown = same ? (abs(premAfter) > abs(premBefore) ? abs(premAfter) - abs(premBefore) : 0n) : abs(premAfter);
  if (grown === 0n) return 0n;
  const created = ceilDiv(ceilDiv(oiRef * mark, E6) * grown, E6);
  return ceilDiv(created * bps, 10_000n);
}
const tradeFee = (qty: bigint, mark: bigint) => ceilDiv(ceilDiv(qty * mark, E6) * 20n, 10_000n);
const eqOf = async (u: User) => (await C.c.view(u.portfolio)).equity;
async function measured(label: string, ixs: TransactionInstruction[], signers: Keypair[], who: User[]) {
  const pre = await C.c.market(), eq0 = await Promise.all(who.map(eqOf));
  const res = await sent(label, ixs, signers);
  const post = await C.c.market(), eq1 = await Promise.all(who.map(eqOf));
  return { res, pre, post, paid: eq0.map((e, i) => e - eq1[i]) };
}
// hand-off: alice sells 50 of her long to gina at 4.90, below the mark; the seller pays the spread and so the fee
const h = await measured("hand-off at 4.90 (Trade mode 2)", [C.c.refreshIx(al.portfolio), L.trade(C.d.percolator, { dex: C.d.dex, market: C.d.market, longPortfolio: al.portfolio, longOwner: al.kp.publicKey, shortPortfolio: gi.portfolio, shortOwner: gi.kp.publicKey, mode: 2, qty: Q(50), execPrice: Q(4.9) })], [al.kp, gi.kp], [al, gi]);
const hFee = impactFee(h.pre.premiumE6, h.post.premiumE6, h.post.oiLong, h.pre.markPrice, 10_000n), hSpread = ceilDiv(Q(50) * (h.pre.markPrice - Q(4.9)), E6);
check(h.res === null && h.post.premiumE6 < 0n && hFee > 0n && h.paid[0] === hSpread + hFee && h.paid[1] === tradeFee(Q(50), h.pre.markPrice) - hSpread,
  `hand-off: premium 0 → ${Number(h.post.premiumE6) / 1e4}%; alice (seller, pays the spread) pays spread ${usd(hSpread)} + impact ${usd(hFee)}; gina pays the trade fee and receives the spread`);
// open above the mark: erin buys 40 from frank at 5.15; the buyer pays the spread and so the fee
const o = await measured("open at 5.15 (Trade mode 0)", await C.c.bilateralIxs(er, fr, 0, Q(40), Q(5.15)), [er.kp, fr.kp], [er, fr]);
const oiRef = o.post.oiLong > o.post.oiShort ? o.post.oiLong : o.post.oiShort;
const oFee = impactFee(o.pre.premiumE6, o.post.premiumE6, oiRef, o.pre.markPrice, 10_000n), oSpread = ceilDiv(Q(40) * (Q(5.15) - o.pre.markPrice), E6), oTrade = tradeFee(Q(40), o.pre.markPrice);
check(o.res === null && oFee > 0n && o.paid[0] === oTrade + oSpread + oFee && o.paid[1] === oTrade - oSpread,
  `open above the mark: premium ${Number(o.pre.premiumE6) / 1e4}% → ${Number(o.post.premiumE6) / 1e4}%; erin pays trade fee ${usd(oTrade)} + spread ${usd(oSpread)} + impact ${usd(oFee)}; frank pays only the trade fee`);
// a trade at the mark moves the premium toward zero: no growth, so no impact fee
const z = await measured("open at the mark", await C.c.bilateralIxs(gi, fr, 0, Q(10), Q(5)), [gi.kp, fr.kp], [gi, fr]);
check(z.res === null && abs(z.post.premiumE6) < abs(z.pre.premiumE6) && z.paid[0] === tradeFee(Q(10), z.pre.markPrice) && z.paid[1] === tradeFee(Q(10), z.pre.markPrice),
  `a trade at the mark moves the premium toward zero (${Number(z.pre.premiumE6) / 1e4}% → ${Number(z.post.premiumE6) / 1e4}%) and pays only the trade fee`);
// short hand-off: bob passes 50 of his short to frank at 5.10, above the mark; bob (buying to cover) pays the spread and the fee
const s = await measured("short hand-off at 5.10 (Trade mode 3)", [C.c.refreshIx(bo.portfolio), C.c.refreshIx(fr.portfolio), L.trade(C.d.percolator, { dex: C.d.dex, market: C.d.market, longPortfolio: bo.portfolio, longOwner: bo.kp.publicKey, shortPortfolio: fr.portfolio, shortOwner: fr.kp.publicKey, mode: 3, qty: Q(50), execPrice: Q(5.1) })], [bo.kp, fr.kp], [bo, fr]);
const sFee = impactFee(s.pre.premiumE6, s.post.premiumE6, s.post.oiShort, s.pre.markPrice, 10_000n), sSpread = ceilDiv(Q(50) * (Q(5.1) - s.pre.markPrice), E6);
check(s.res === null && sFee > 0n && s.paid[0] === sSpread + sFee && s.paid[1] === tradeFee(Q(50), s.pre.markPrice) - sSpread,
  `short hand-off above the mark: premium ${Number(s.pre.premiumE6) / 1e4}% → ${Number(s.post.premiumE6) / 1e4}%; bob pays spread ${usd(sSpread)} + impact ${usd(sFee)}; frank pays the trade fee and receives the spread`);
const dex = await C.c.dex();
check((await C.c.conservation()).ok && dex.totalSurplus > 0n, `vault balanced; trade and impact fees are in the protocol surplus (${usd(dex.totalSurplus)})`);
// ------------------------------------------------------------------ batched refresh
out("\n## Batched RefreshLeg (keeper)\n");
{ // a block of its own: the names below are used by earlier sections
  const RB = await market("Program regression B (fictional)");
  const bu: User[] = [];
  for (let i = 0; i < 16; i++) { const u = await RB.c.createUser(`b${i}`, Q(1_000)); await RB.c.deposit(u, Q(1_000)); bu.push(u); }
  await sent("SetMaxOi", [auth(RB.d, 3, u64(Q(100_000)))]);
  for (let i = 0; i < 16; i += 2) await sent(`open b${i}/b${i + 1}`, await RB.c.bilateralIxs(bu[i], bu[i + 1], 0, Q(10)), [bu[i].kp, bu[i + 1].kp]);
  await oracleStep(RB.d, B.c, Q(5.1)); // every leg is now stale against the new K indices
  const group = bu.slice(0, 15).map((u) => u.portfolio);
  const before = await Promise.all(group.map((p) => RB.c.view(p)));
  const msg = new TransactionMessage({ payerKey: admin.publicKey, recentBlockhash: "11111111111111111111111111111111", instructions: group.map((p) => RB.c.refreshIx(p)) }).compileToV0Message();
  const bytes = new VersionedTransaction(msg).serialize().length;
  const res = await sent("RefreshLeg ×15", group.map((p) => RB.c.refreshIx(p)));
  const after = await Promise.all(group.map((p) => RB.c.view(p)));
  check(res === null && after.every((v, i) => v.lastRefreshSlot > before[i].lastRefreshSlot),
    `15 RefreshLeg instructions in one transaction (${bytes} of 1,232 bytes without the compute-budget instruction) refresh all 15 positions`);
  check((await RB.c.conservation()).ok, "vault balanced after the batched refresh");
}
r.finish(`programs-${CLUSTER}.md`);
