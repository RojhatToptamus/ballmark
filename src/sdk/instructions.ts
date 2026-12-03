// Instruction builders for every user action. The user's wallet is the fee payer and the only signer. The Node
// client, the guardian and the tests use these same builders, so each action has one implementation.
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction, type AccountInfo } from "@solana/web3.js";
import * as L from "../percolator/index.ts";
import { LM } from "../percolator/index.ts";
import type { ChainConfig } from "./config.ts";
import { accountSeed, derivedAccounts, isBookOf, isPortfolioOf, usdcAccount } from "./accounts.ts";
import { createAssociatedTokenAccountIx } from "./token.ts";

/** RefreshLeg (permissionless): settles a portfolio's leg in `market` (default: the deployment's market). */
export const refreshIx = (cfg: ChainConfig, portfolio: PublicKey, market: PublicKey = cfg.market) =>
  L.refreshLeg(cfg.percolator, { dex: cfg.dex, market, portfolio });

/** Space for a seed-derived account: create it, or, when lamports were sent to the address before it existed (which
 *  makes createAccountWithSeed fail), top it up to the rent minimum and allocate it with the seed. */
function allocateIxs(owner: PublicKey, address: PublicKey, info: AccountInfo<Buffer> | null, seed: string, space: number, programId: PublicKey, rent: number): { ixs: TransactionInstruction[]; lamports: number } {
  if (!info) return { ixs: [SystemProgram.createAccountWithSeed({ fromPubkey: owner, basePubkey: owner, seed, newAccountPubkey: address, lamports: rent, space, programId })], lamports: rent };
  const top = Math.max(0, rent - info.lamports);
  const topUp = top > 0 ? [SystemProgram.transfer({ fromPubkey: owner, toPubkey: address, lamports: top })] : [];
  if (info.owner.equals(programId) && info.data.length === space && info.data.readUInt32LE(0) === 0) return { ixs: topUp, lamports: top };
  if (!info.owner.equals(SystemProgram.programId) || info.data.length > 0) throw new Error(`${address.toBase58()} is already used by another program`);
  return { ixs: [...topUp, SystemProgram.allocate({ accountPubkey: address, basePubkey: owner, seed, space, programId })], lamports: top };
}

/**
 * Create the wallet's trading accounts at their derived addresses: a core portfolio and a LimitMatcher book bound to
 * it. Creation and initialization share one transaction, so no other key can initialize the fresh accounts. The
 * wallet pays the rent (`rentLamports`) and is the only signer (`signers` is empty). `ixs` is empty when both
 * accounts exist and are bound.
 */
export async function createTradingAccountIxs(conn: Connection, cfg: ChainConfig, owner: PublicKey): Promise<{ ixs: TransactionInstruction[]; portfolio: PublicKey; book: PublicKey; signers: Keypair[]; rentLamports: bigint }> {
  const { portfolio, book } = await derivedAccounts(cfg, owner);
  const [[pf, bk], pfRent, bkRent] = await Promise.all([
    conn.getMultipleAccountsInfo([portfolio, book], "confirmed"),
    conn.getMinimumBalanceForRentExemption(L.PORTFOLIO_SIZE, "confirmed"),
    conn.getMinimumBalanceForRentExemption(LM.BOOK_SIZE, "confirmed"),
  ]);
  const ixs: TransactionInstruction[] = [];
  let rent = 0;
  const pfReady = isPortfolioOf(cfg, owner, pf), bkReady = isBookOf(cfg, owner, bk);
  if (!pfReady) {
    const a = allocateIxs(owner, portfolio, pf, accountSeed("portfolio", cfg.dex), L.PORTFOLIO_SIZE, cfg.percolator, pfRent);
    ixs.push(...a.ixs, L.initPortfolio(cfg.percolator, { dex: cfg.dex, portfolio, owner }));
    rent += a.lamports;
  }
  if (!bkReady) {
    const a = allocateIxs(owner, book, bk, accountSeed("book", cfg.dex), LM.BOOK_SIZE, cfg.limitMatcher, bkRent);
    ixs.push(...a.ixs, LM.initBook(cfg.limitMatcher, { ctx: book, owner, percolator: cfg.percolator, dex: cfg.dex }));
    rent += a.lamports;
  }
  if (!(pfReady && pf && L.parsePortfolio(pf.data).matcherCtx.equals(book))) ixs.push(L.setPortfolioMatcher(cfg.percolator, { portfolio, owner, matcherCtx: book }));
  return { ixs, portfolio, book, signers: [], rentLamports: BigInt(rent) };
}

const positive = (v: bigint, what: string) => { if (v <= 0n) throw new RangeError(`${what} must be positive`); return v; };

/** Move test USDC from the wallet's associated token account into the portfolio. */
export function depositIxs(cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, amount: bigint): TransactionInstruction[] {
  return [L.depositCollateral(cfg.percolator, cfg, { portfolio: accounts.portfolio, depositor: owner, sourceToken: usdcAccount(cfg, owner), amount: positive(amount, "amount") })];
}

/** Withdraw to the wallet's associated token account (created if missing). Every open leg is refreshed in the same
 *  transaction and its market passed along, as the core requires. */
export async function withdrawIxs(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, amount: bigint): Promise<TransactionInstruction[]> {
  const info = await conn.getAccountInfo(accounts.portfolio, "confirmed");
  if (!info) throw new Error(`portfolio ${accounts.portfolio.toBase58()} not found`);
  const legs = L.openLegs(L.parsePortfolio(info.data)), ata = usdcAccount(cfg, owner);
  let ix = L.withdrawCollateral(cfg.percolator, cfg, { portfolio: accounts.portfolio, owner, destToken: ata, amount: positive(amount, "amount") });
  if (legs.length) ix = L.appendLegMarkets(ix, legs.map((l) => l.market));
  return [createAssociatedTokenAccountIx(owner, owner, cfg.mint), ...legs.map((l) => refreshIx(cfg, accounts.portfolio, l.market)), ix];
}

export interface OrderInput {
  side: "bid" | "ask";
  price: bigint;
  qty: bigint;
  /** Book slot 0..7. An occupied slot is replaced; see freeOrderSlot. */
  index: number;
  /** LM.FLAG bits. */
  flags?: number;
  /** 0 or omitted: no expiry. */
  expirySlot?: bigint;
}

/** Rest a LIMIT order in the wallet's book. Orders do not reserve collateral: margin is checked when it fills. */
export function placeOrderIxs(cfg: ChainConfig, owner: PublicKey, accounts: { book: PublicKey }, o: OrderInput): TransactionInstruction[] {
  if (!Number.isInteger(o.index) || o.index < 0 || o.index >= LM.MAX_ORDERS) throw new RangeError(`order slot must be 0..${LM.MAX_ORDERS - 1}`);
  if (o.price > L.MAX_PRICE) throw new RangeError("price is above the maximum the core accepts");
  return [LM.placeOrder(cfg.limitMatcher, { ctx: accounts.book, owner, slot: o.index, isBuy: o.side === "bid", marketId: cfg.marketId,
    limitPrice: positive(o.price, "price"), qty: positive(o.qty, "quantity"), flags: o.flags ?? 0, expirySlot: o.expirySlot ?? 0n })];
}

export function cancelOrderIxs(cfg: ChainConfig, owner: PublicKey, accounts: { book: PublicKey }, index: number | "all"): TransactionInstruction[] {
  if (index === "all") return [LM.cancelAll(cfg.limitMatcher, { ctx: accounts.book, owner })];
  if (!Number.isInteger(index) || index < 0 || index >= LM.MAX_ORDERS) throw new RangeError(`order slot must be 0..${LM.MAX_ORDERS - 1}`);
  return [LM.cancelOrder(cfg.limitMatcher, { ctx: accounts.book, owner, slot: index })];
}

/** One fill against a maker's book through TradeWithMatcher. */
export interface FillTarget {
  maker: { portfolio: PublicKey; book: PublicKey };
  /** Upper bound; the matcher fills min(qty, the order's remaining quantity). */
  qty: bigint;
  /** Worst price for the taker. It also decides which of the maker's orders are eligible: the matcher takes the
   *  first eligible slot in index order. 0 = no limit beyond the band. */
  limitPrice: bigint;
  /** 4 NETTED: buy or sell whatever both positions are. 1 CLOSE: both sides reduce. 0 OPEN: both sides increase. */
  mode: 0 | 1 | 4;
}

/**
 * RefreshLeg for each maker with an open leg in the market, then for the taker, then one TradeWithMatcher per fill
 * (the Instructions sysvar is its first extra account, as the LimitMatcher requires). The taker is refreshed last so
 * that a refresh-only simulation of the same prefix leaves the taker exactly as the trades find it.
 * `refreshed` lists the refreshed portfolios in instruction order; the first TradeWithMatcher follows them.
 */
export async function fillIxs(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, side: "buy" | "sell", fills: FillTarget[]): Promise<{ ixs: TransactionInstruction[]; refreshed: PublicKey[] }> {
  const makers = [...new Map(fills.map((f) => [f.maker.portfolio.toBase58(), f.maker.portfolio])).values()].filter((m) => !m.equals(accounts.portfolio));
  const infos = await conn.getMultipleAccountsInfo([accounts.portfolio, ...makers], "confirmed");
  if (!infos[0]) throw new Error(`portfolio ${accounts.portfolio.toBase58()} not found`);
  const hasLeg = (i: AccountInfo<Buffer> | null) => !!i && L.openLegs(L.parsePortfolio(i.data)).some((l) => l.market.equals(cfg.market));
  const refreshed = [...makers.filter((_m, i) => hasLeg(infos[i + 1])), ...(hasLeg(infos[0]) ? [accounts.portfolio] : [])];
  const trades = fills.map((f) => L.tradeWithMatcher(cfg.percolator, {
    dex: cfg.dex, takerPortfolio: accounts.portfolio, taker: owner, lpPortfolio: f.maker.portfolio, matcherProgram: cfg.limitMatcher, matcherCtx: f.maker.book,
    legs: [{ market: cfg.market, mode: f.mode, takerIsLong: f.mode === 1 ? side === "sell" : side === "buy", maxQty: positive(f.qty, "quantity"), limitPrice: f.limitPrice }],
    extraAccounts: [LM.SYSVAR_INSTRUCTIONS],
  }));
  return { ixs: [...refreshed.map((p) => refreshIx(cfg, p)), ...trades], refreshed };
}
