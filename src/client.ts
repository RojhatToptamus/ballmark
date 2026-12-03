// Keypair convenience layer for scripts and tests. Every instruction comes from the SDK builders (src/sdk), the same
// code a browser wallet uses; here the admin key pays the network fees and the user's keypair co-signs. Every number
// returned by `view` is read from on-chain accounts.
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createMintToInstruction } from "@solana/spl-token";
import { Chain } from "./chain.ts";
import { chainConfigOf, Deployment } from "./deployment.ts";
import * as L from "./percolator/index.ts";
import type { ChainConfig } from "./sdk/config.ts";
import { usdcAccount } from "./sdk/accounts.ts";
import { fetchRestingOrders, type RestingOrder } from "./sdk/book.ts";
import { cancelOrderIxs, createTradingAccountIxs, depositIxs, fillIxs, placeOrderIxs, refreshIx, withdrawIxs, type OrderInput } from "./sdk/instructions.ts";
import { marketView, portfolioView, type PortfolioView } from "./sdk/reads.ts";
import { createAssociatedTokenAccountIx } from "./sdk/token.ts";

export interface User { name: string; kp: Keypair; token: PublicKey; portfolio: PublicKey; book: PublicKey }
/** The SDK portfolio view plus the position flattened for test assertions ("flat" and 0 without a position). */
export type UserView = PortfolioView & { side: "flat" | "long" | "short"; qty: bigint; pendingProfit: bigint; lastRefreshSlot: bigint };
/** SOL a test user receives for account rent (portfolio, book, token account); the admin key pays the fees. */
const USER_LAMPORTS = 0.05 * LAMPORTS_PER_SOL;

export class Client {
  cfg: ChainConfig;
  constructor(public chain: Chain, public d: Deployment) { this.cfg = chainConfigOf(d); }
  market = async () => L.parseMarket(await this.chain.data(this.d.market));
  portfolio = async (p: PublicKey) => L.parsePortfolio(await this.chain.data(p));
  dex = async () => L.parseDex(await this.chain.data(this.d.dex));
  refreshIx = (p: PublicKey) => refreshIx(this.cfg, p);
  private sendAs = (u: User, label: string, ixs: TransactionInstruction[]) => this.chain.send(`${u.name}: ${label}`, ixs, [u.kp]);

  /** New keypair user: SOL for rent, test USDC minted into its associated token account (the admin is the mint
   *  authority), and its portfolio and book created by the SDK at the derived addresses. */
  async createUser(name: string, testUsdc: bigint): Promise<User> {
    const kp = Keypair.generate(), owner = kp.publicKey, admin = this.chain.payer.publicKey, token = usdcAccount(this.cfg, owner);
    await this.chain.send(`${name}: SOL for rent + test USDC`, [
      SystemProgram.transfer({ fromPubkey: admin, toPubkey: owner, lamports: USER_LAMPORTS }),
      createAssociatedTokenAccountIx(admin, owner, this.d.mint),
      ...(testUsdc > 0n ? [createMintToInstruction(this.d.mint, token, admin, testUsdc)] : []),
    ]);
    const a = await createTradingAccountIxs(this.chain.conn, this.cfg, owner);
    const u: User = { name, kp, token, portfolio: a.portfolio, book: a.book };
    await this.sendAs(u, "create portfolio and book", a.ixs);
    return u;
  }
  deposit = (u: User, amount: bigint) => this.sendAs(u, "DepositCollateral", depositIxs(this.cfg, u.kp.publicKey, u, amount));
  withdrawIxs = (u: User, amount: bigint) => withdrawIxs(this.chain.conn, this.cfg, u.kp.publicKey, u, amount);
  async withdraw(u: User, amount: bigint) { return this.sendAs(u, "WithdrawCollateral", await this.withdrawIxs(u, amount)); }

  // ---- order book (personal LimitMatcher books)
  placeOrder = (u: User, o: OrderInput) => this.sendAs(u, "PlaceOrder", placeOrderIxs(this.cfg, u.kp.publicKey, u, o));
  cancelAll = (u: User) => this.sendAs(u, "CancelAll", cancelOrderIxs(this.cfg, u.kp.publicKey, u, "all"));
  /** Taker trade against one maker's resting orders; only the taker signs. mode 4 (default) buys or sells whatever
   *  the positions are, 0 opens only, 1 reduces both sides. */
  async takeIxs(taker: User, maker: { portfolio: PublicKey; book: PublicKey }, o: { side: "buy" | "sell"; qty: bigint; limitPrice?: bigint; mode?: 0 | 1 | 4 }) {
    return (await fillIxs(this.chain.conn, this.cfg, taker.kp.publicKey, taker, o.side, [{ maker, qty: o.qty, limitPrice: o.limitPrice ?? 0n, mode: o.mode ?? 4 }])).ixs;
  }
  async take(taker: User, maker: { portfolio: PublicKey; book: PublicKey }, o: { side: "buy" | "sell"; qty: bigint; limitPrice?: bigint; mode?: 0 | 1 | 4 }) {
    return this.sendAs(taker, `TradeWithMatcher (${o.side})`, await this.takeIxs(taker, maker, o));
  }
  /** Bilateral trade signed by both sides (test scripts only). mode 0 = open, 1 = close; execPrice 0 = at mark. */
  async bilateralIxs(long: User, short: User, mode: number, qty: bigint, execPrice = 0n) {
    const refresh: TransactionInstruction[] = [];
    for (const u of [long, short]) if (L.openLegs(await this.portfolio(u.portfolio)).some((l) => l.market.equals(this.d.market))) refresh.push(this.refreshIx(u.portfolio));
    return [...refresh, L.trade(this.cfg.percolator, { dex: this.d.dex, market: this.d.market, longPortfolio: long.portfolio, longOwner: long.kp.publicKey, shortPortfolio: short.portfolio, shortOwner: short.kp.publicKey, mode, qty, execPrice })];
  }
  async bilateral(long: User, short: User, mode: number, qty: bigint, execPrice = 0n) {
    return this.chain.send(`Trade ${mode === 0 ? "open" : "close"}: ${long.name} / ${short.name}`, await this.bilateralIxs(long, short, mode, qty, execPrice), [long.kp, short.kp]);
  }

  // ---- reads
  async view(p: PublicKey): Promise<UserView> {
    const { context, value: [pf, mk] } = await this.chain.conn.getMultipleAccountsInfoAndContext([p, this.d.market], "confirmed");
    if (!pf || !mk) throw new Error(`portfolio ${p.toBase58()} or the market account not found`);
    const v = portfolioView(p, pf.data, marketView(this.d.market, mk.data, BigInt(context.slot))), pos = v.position;
    return { ...v, side: pos?.side ?? "flat", qty: pos?.qty ?? 0n, pendingProfit: pos?.pendingProfit ?? 0n, lastRefreshSlot: pos?.lastRefreshSlot ?? 0n };
  }
  /** Every live resting order of the market across all personal books (information only; not consensus state). */
  orderBook = async (): Promise<RestingOrder[]> => (await fetchRestingOrders(this.chain.conn, this.cfg)).orders;
  /** Vault token balance == Dex.vaultBalance == C + I + R + S + F. */
  async conservation() {
    const d = await this.dex(), tok = await this.chain.tokenBalance(this.d.vault);
    const sum = d.totalCapital + d.totalInsurance + d.totalResidual + d.totalSurplus + d.totalRewards;
    return { ok: tok === d.vaultBalance && sum === d.vaultBalance, vault: tok, capital: d.totalCapital, residual: d.totalResidual, surplus: d.totalSurplus, insurance: d.totalInsurance };
  }
}
