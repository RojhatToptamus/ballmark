// On-chain reads for one wallet. A snapshot comes from one getMultipleAccountsInfo call, so all values share a slot.
import { Connection, PublicKey } from "@solana/web3.js";
import * as L from "../percolator/index.ts";
import { LM } from "../percolator/index.ts";
import type { ChainConfig } from "./config.ts";
import type { TradingAccountKeys } from "./accounts.ts";
import { usdcAccount } from "./accounts.ts";
import { priceBand } from "./math.ts";
import { readTokenAccount } from "./token.ts";

export interface MarketParamsView {
  imBps: bigint; mmBps: bigint; minMm: bigint; tradeFeeBps: bigint; liqFeeBps: bigint;
  /** Trade band, premium cap and largest oracle step, in basis points of the mark. */
  maxMoveBps: bigint;
  /** Price-impact fee rate (patch C5 stores it in Market.maxInsDrawBps). */
  impactFeeBps: bigint;
  maxStaleness: bigint; exitWindow: bigint;
}
export interface MarketView {
  address: PublicKey;
  marketId: bigint;
  /** L.STATUS: 0 active, 1 wind-down, 2 resolved, 3 tombstoned. */
  status: number;
  deficitMode: boolean;
  markPrice: bigint;
  band: { low: bigint; high: bigint };
  premiumE6: bigint;
  lastOracleSlot: bigint;
  oracleAgeSlots: bigint;
  /** Opens and liquidations fail with oracleStale once the oracle age exceeds maxStaleness. */
  stale: boolean;
  oiLong: bigint; oiShort: bigint; maxOi: bigint;
  rawBasisLong: bigint; rawBasisShort: bigint;
  /** ADL indices, 1e9 = no reduction. */
  adlLong: bigint; adlShort: bigint;
  params: MarketParamsView;
}

export function marketView(address: PublicKey, data: Buffer, slot: bigint): MarketView {
  const m = L.parseMarket(data), age = slot > m.lastOracleSlot ? slot - m.lastOracleSlot : 0n;
  return {
    address, marketId: m.marketId, status: m.status, deficitMode: L.deficitMode(data),
    markPrice: m.markPrice, band: priceBand(m.markPrice, m.maxMoveBps), premiumE6: m.premiumE6,
    lastOracleSlot: m.lastOracleSlot, oracleAgeSlots: age, stale: age > m.maxStaleness,
    oiLong: m.oiLong, oiShort: m.oiShort, maxOi: m.maxOi, rawBasisLong: m.rawBasisLong, rawBasisShort: m.rawBasisShort,
    adlLong: m.adlLong, adlShort: m.adlShort,
    params: { imBps: m.imBps, mmBps: m.mmBps, minMm: m.minMm, tradeFeeBps: m.tradeFeeBps, liqFeeBps: m.liqFeeBps,
      maxMoveBps: m.maxMoveBps, impactFeeBps: m.maxInsDrawBps, maxStaleness: m.maxStaleness, exitWindow: m.exitWindow },
  };
}

export interface PositionView {
  side: "long" | "short";
  /** Size after ADL as the core computes margins: floor(rawBasis × adlIndex / 1e9). */
  qty: bigint;
  /** Quantity that closes the position completely (the core's close cap); it can exceed `qty` by a few 1e-6. */
  closeQty: bigint;
  rawBasis: bigint;
  /** Profit credited to the position but not yet paid into capital; it is paid once the losing side settles. */
  pendingProfit: bigint;
  lastRefreshSlot: bigint;
}
export interface PortfolioView {
  address: PublicKey;
  owner: PublicKey;
  portfolioId: bigint;
  capital: bigint;
  lockedMm: bigint;
  /** capital + lockedMm: the account value as of the last settlement. */
  equity: bigint;
  initialMargin: bigint;
  maintenanceMargin: bigint;
  /** min(capital, equity − initial margin) as of the last settlement; the mark may have moved since. */
  withdrawable: bigint;
  position: PositionView | null;
}

/** The core's close cap for a leg (Program.lean legCloseCapU64). */
function closeCap(rawLeg: bigint, oiSide: bigint, rawSide: bigint): bigint {
  if (rawLeg === 0n || oiSide === 0n || rawSide === 0n) return 0n;
  if (oiSide === rawSide) return rawLeg < oiSide ? rawLeg : oiSide;
  const q = (rawLeg * oiSide + rawSide - 1n) / rawSide;
  return q < oiSide ? q : oiSide;
}

export function portfolioView(address: PublicKey, data: Buffer, market: MarketView): PortfolioView {
  const p = L.parsePortfolio(data);
  const leg = p.legs.find((l) => l.market.equals(market.address) && l.side !== L.SIDE.FLAT && l.rawBasis > 0n);
  const equity = p.capital + p.totalLockedMm, free = equity > p.totalIm ? equity - p.totalIm : 0n;
  let position: PositionView | null = null;
  if (leg) {
    const long = leg.side === L.SIDE.LONG;
    const [adl, oi, raw] = long ? [market.adlLong, market.oiLong, market.rawBasisLong] : [market.adlShort, market.oiShort, market.rawBasisShort];
    position = { side: long ? "long" : "short", qty: (leg.rawBasis * adl) / L.ADL_ONE, closeQty: closeCap(leg.rawBasis, oi, raw),
      rawBasis: leg.rawBasis, pendingProfit: leg.posPnl, lastRefreshSlot: leg.lastRefreshSlot };
  }
  return { address, owner: p.owner, portfolioId: p.portfolioId, capital: p.capital, lockedMm: p.totalLockedMm, equity,
    initialMargin: p.totalIm, maintenanceMargin: p.totalMm, withdrawable: free < p.capital ? free : p.capital, position };
}

export interface OwnOrder {
  /** Slot inside the book, 0..7. */
  index: number;
  marketId: bigint;
  /** LM.ORD; the SDK places LIMIT orders only. */
  type: number;
  side: "bid" | "ask";
  price: bigint;
  qty: bigint;
  flags: number;
  expirySlot: bigint;
}
export const ownOrders = (bookData: Buffer): OwnOrder[] => LM.parseBook(bookData).orders.map((o) => ({
  index: o.slot, marketId: o.marketId, type: o.type, side: o.isBuy ? "bid" : "ask", price: o.limitPrice, qty: o.remainingQty, flags: o.flags, expirySlot: o.expirySlot,
}));
/** The lowest free order slot, or null when all 8 are in use. */
export function freeOrderSlot(orders: OwnOrder[]): number | null {
  for (let i = 0; i < LM.MAX_ORDERS; i++) if (!orders.some((o) => o.index === i)) return i;
  return null;
}

export interface UserSnapshot {
  slot: number;
  market: MarketView;
  portfolio: PortfolioView | null;
  /** Every active order of the wallet's book, in all markets (they share the 8 slots). */
  orders: OwnOrder[];
  /** Test USDC in the wallet's associated token account; 0 when the account does not exist. */
  usdc: bigint;
  usdcAccountExists: boolean;
  /** SOL balance of the wallet in lamports. */
  lamports: bigint;
}

export async function readUserSnapshot(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: TradingAccountKeys): Promise<UserSnapshot> {
  const ata = usdcAccount(cfg, owner);
  const keys = [cfg.market, owner, ata, accounts.portfolio ?? cfg.market, accounts.book ?? cfg.market];
  const { context, value: [mk, wallet, usdc, pf, bk] } = await conn.getMultipleAccountsInfoAndContext(keys, "confirmed");
  if (!mk) throw new Error(`market account ${cfg.market.toBase58()} not found`);
  const market = marketView(cfg.market, mk.data, BigInt(context.slot));
  const token = readTokenAccount(usdc);
  if (token && !token.mint.equals(cfg.mint)) throw new Error(`${ata.toBase58()} is not a test-USDC account`);
  return {
    slot: context.slot, market,
    portfolio: accounts.portfolio && pf ? portfolioView(accounts.portfolio, pf.data, market) : null,
    orders: accounts.book && bk ? ownOrders(bk.data) : [],
    usdc: token?.amount ?? 0n, usdcAccountExists: token !== null, lamports: BigInt(wallet?.lamports ?? 0),
  };
}
