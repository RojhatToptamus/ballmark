// User-side actions. Every function sends a real transaction to the Percolator core or the LimitMatcher;
// every number returned by `view` is read from on-chain accounts.
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAccount, mintTo } from "@solana/spl-token";
import { Chain } from "./chain.ts";
import { Deployment } from "./deployment.ts";
import * as L from "./percolator/index.ts";
import { LM } from "./percolator/index.ts";

export interface User { name: string; kp: Keypair; token: PublicKey; portfolio: PublicKey; book: PublicKey }
export interface PortfolioView {
  capital: bigint; lockedMm: bigint; equity: bigint; initialMargin: bigint; maintenanceMargin: bigint; withdrawable: bigint;
  side: "flat" | "long" | "short"; qty: bigint; pendingProfit: bigint; lastRefreshSlot: bigint;
}
export interface BookOrder { owner: PublicKey; portfolio: PublicKey; book: PublicKey; slot: number; isBuy: boolean; limitPrice: bigint; qty: bigint; flags: number }

export class Client {
  P: PublicKey; LMP: PublicKey; V: L.VaultAccounts;
  constructor(public chain: Chain, public d: Deployment) {
    this.P = d.percolator; this.LMP = d.limitMatcher; this.V = { dex: d.dex, mint: d.mint, vault: d.vault };
  }
  market = async () => L.parseMarket(await this.chain.data(this.d.market));
  portfolio = async (p: PublicKey) => L.parsePortfolio(await this.chain.data(p));
  dex = async () => L.parseDex(await this.chain.data(this.d.dex));

  /** New user: token account with test USDC (the admin is the mint authority), portfolio, personal order book. */
  async createUser(name: string, testUsdc: bigint): Promise<User> {
    const kp = Keypair.generate(), c = this.chain;
    const token = await createAccount(c.conn, c.payer, this.d.mint, kp.publicKey, Keypair.generate());
    if (testUsdc > 0n) await mintTo(c.conn, c.payer, this.d.mint, token, c.payer, testUsdc);
    const portfolio = Keypair.generate(), book = Keypair.generate();
    const rent = (n: number) => c.conn.getMinimumBalanceForRentExemption(n);
    await c.send(`${name}: InitPortfolio + InitBook + SetPortfolioMatcher`, [
      SystemProgram.createAccount({ fromPubkey: c.payer.publicKey, newAccountPubkey: portfolio.publicKey, lamports: await rent(L.PORTFOLIO_SIZE), space: L.PORTFOLIO_SIZE, programId: this.P }),
      L.initPortfolio(this.P, { dex: this.d.dex, portfolio: portfolio.publicKey, owner: kp.publicKey }),
      SystemProgram.createAccount({ fromPubkey: c.payer.publicKey, newAccountPubkey: book.publicKey, lamports: await rent(LM.BOOK_SIZE), space: LM.BOOK_SIZE, programId: this.LMP }),
      LM.initBook(this.LMP, { ctx: book.publicKey, owner: kp.publicKey, percolator: this.P, dex: this.d.dex }),
      L.setPortfolioMatcher(this.P, { portfolio: portfolio.publicKey, owner: kp.publicKey, matcherCtx: book.publicKey }),
    ], [portfolio, book, kp]);
    return { name, kp, token, portfolio: portfolio.publicKey, book: book.publicKey };
  }
  deposit(u: User, amount: bigint) {
    return this.chain.send(`${u.name}: DepositCollateral`, [L.depositCollateral(this.P, this.V, { portfolio: u.portfolio, depositor: u.kp.publicKey, sourceToken: u.token, amount })], [u.kp]);
  }
  private async hasLeg(p: PublicKey) { return L.openLegs(await this.portfolio(p)).some((l) => l.market.equals(this.d.market)); }
  refreshIx = (p: PublicKey) => L.refreshLeg(this.P, { dex: this.d.dex, market: this.d.market, portfolio: p });
  private async refreshIxs(...ps: PublicKey[]) { const out: TransactionInstruction[] = []; for (const p of ps) if (await this.hasLeg(p)) out.push(this.refreshIx(p)); return out; }
  async withdrawIxs(u: User, amount: bigint) {
    let ix = L.withdrawCollateral(this.P, this.V, { portfolio: u.portfolio, owner: u.kp.publicKey, destToken: u.token, amount });
    if (await this.hasLeg(u.portfolio)) ix = L.appendLegMarkets(ix, [this.d.market]);
    return [...(await this.refreshIxs(u.portfolio)), ix];
  }
  async withdraw(u: User, amount: bigint) { return this.chain.send(`${u.name}: WithdrawCollateral`, await this.withdrawIxs(u, amount), [u.kp]); }

  // ---- order book (personal LimitMatcher books)
  placeOrder(u: User, o: { slot: number; isBuy: boolean; limitPrice: bigint; qty: bigint; flags?: number }) {
    return this.chain.send(`${u.name}: PlaceOrder`, [LM.placeOrder(this.LMP, { ctx: u.book, owner: u.kp.publicKey, marketId: this.d.marketId, ...o })], [u.kp]);
  }
  cancelAll(u: User) { return this.chain.send(`${u.name}: CancelAll`, [LM.cancelAll(this.LMP, { ctx: u.book, owner: u.kp.publicKey })], [u.kp]); }
  /** Taker trade against a maker's resting orders. Only the taker signs. mode: 4 = buy/sell (netted), 0 = open only, 1 = reduce only. */
  async takeIxs(taker: User, maker: { portfolio: PublicKey; book: PublicKey }, o: { takerIsLong: boolean; maxQty: bigint; limitPrice?: bigint; mode?: number }) {
    return [...(await this.refreshIxs(taker.portfolio, maker.portfolio)),
      L.tradeWithMatcher(this.P, { dex: this.d.dex, takerPortfolio: taker.portfolio, taker: taker.kp.publicKey, lpPortfolio: maker.portfolio, matcherProgram: this.LMP, matcherCtx: maker.book,
        legs: [{ market: this.d.market, mode: o.mode ?? L.TRADE_MODE.NETTED, takerIsLong: o.takerIsLong, maxQty: o.maxQty, limitPrice: o.limitPrice ?? 0n }], extraAccounts: [LM.SYSVAR_INSTRUCTIONS] })];
  }
  async take(taker: User, maker: { portfolio: PublicKey; book: PublicKey }, o: { takerIsLong: boolean; maxQty: bigint; limitPrice?: bigint; mode?: number }) {
    return this.chain.send(`${taker.name}: TradeWithMatcher (${o.takerIsLong ? "buy" : "sell"})`, await this.takeIxs(taker, maker, o), [taker.kp]);
  }
  /** Bilateral trade signed by both sides. mode 0 = open, 1 = close; execPrice 0 = at mark. */
  async bilateralIxs(long: User, short: User, mode: number, qty: bigint, execPrice = 0n) {
    return [...(await this.refreshIxs(long.portfolio, short.portfolio)),
      L.trade(this.P, { dex: this.d.dex, market: this.d.market, longPortfolio: long.portfolio, longOwner: long.kp.publicKey, shortPortfolio: short.portfolio, shortOwner: short.kp.publicKey, mode, qty, execPrice })];
  }
  async bilateral(long: User, short: User, mode: number, qty: bigint, execPrice = 0n) {
    return this.chain.send(`Trade ${mode === 0 ? "open" : "close"}: ${long.name} / ${short.name}`, await this.bilateralIxs(long, short, mode, qty, execPrice), [long.kp, short.kp]);
  }

  // ---- reads
  async view(p: PublicKey): Promise<PortfolioView> {
    const pf = await this.portfolio(p), mk = await this.market();
    const leg = pf.legs.find((l) => l.market.equals(this.d.market) && l.side !== L.SIDE.FLAT);
    const equity = pf.capital + pf.totalLockedMm;
    const free = equity > pf.totalIm ? equity - pf.totalIm : 0n;
    const adl = leg ? (leg.side === L.SIDE.LONG ? mk.adlLong : mk.adlShort) : 0n;
    return { capital: pf.capital, lockedMm: pf.totalLockedMm, equity, initialMargin: pf.totalIm, maintenanceMargin: pf.totalMm, withdrawable: free < pf.capital ? free : pf.capital,
      side: leg ? leg.sideName : "flat", qty: leg ? (leg.rawBasis * adl) / L.ADL_ONE : 0n, pendingProfit: leg?.posPnl ?? 0n, lastRefreshSlot: leg?.lastRefreshSlot ?? 0n };
  }
  /** Every resting order for this market across all personal books (information only; not consensus state). */
  async orderBook(): Promise<BookOrder[]> {
    const books = await this.chain.accountsBySize(this.LMP, LM.BOOK_SIZE);
    const pfls = await this.chain.accountsBySize(this.P, L.PORTFOLIO_SIZE);
    const byBook = new Map<string, PublicKey>();
    for (const a of pfls) { try { const p = L.parsePortfolio(a.data); if (p.dex.equals(this.d.dex)) byBook.set(p.matcherCtx.toBase58(), a.pubkey); } catch { /* not a portfolio */ } }
    const out: BookOrder[] = [];
    for (const b of books) {
      const book = LM.parseBook(b.data), portfolio = byBook.get(b.pubkey.toBase58());
      if (!book.dex.equals(this.d.dex) || !portfolio) continue;
      for (const o of book.orders) if (o.marketId === this.d.marketId && o.type === LM.ORD.LIMIT && o.remainingQty > 0n)
        out.push({ owner: book.owner, portfolio, book: b.pubkey, slot: o.slot, isBuy: o.isBuy, limitPrice: o.limitPrice, qty: o.remainingQty, flags: o.flags });
    }
    return out.sort((a, b) => (a.limitPrice < b.limitPrice ? 1 : -1));
  }
  /** Vault token balance == Dex.vaultBalance == C + I + R + S + F. */
  async conservation() {
    const d = await this.dex(), tok = await this.chain.tokenBalance(this.d.vault);
    const sum = d.totalCapital + d.totalInsurance + d.totalResidual + d.totalSurplus + d.totalRewards;
    return { ok: tok === d.vaultBalance && sum === d.vaultBalance, vault: tok, capital: d.totalCapital, residual: d.totalResidual, surplus: d.totalSurplus, insurance: d.totalInsurance };
  }
}
