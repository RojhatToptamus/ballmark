// Snapshots for the agents' unit tests: a market at mark 5.000000 with a ±3% band, no network.
import { Keypair, PublicKey } from "@solana/web3.js";
import type { RestingOrder } from "../../src/sdk/book.ts";
import type { MarketView, OwnOrder, PortfolioView, PositionView } from "../../src/sdk/reads.ts";
import { priceBand } from "../../src/sdk/math.ts";
import type { Snapshot } from "../src/state.ts";

export const E6 = 1_000_000n;
export const T0 = Date.parse("2026-12-06T12:00:00.000Z");
export const MIN = 60_000;
export const wallet = Keypair.generate().publicKey;

export function market(over: Partial<MarketView> = {}): MarketView {
  const markPrice = over.markPrice ?? 5n * E6;
  return {
    address: PublicKey.default, marketId: 1n, status: 0, deficitMode: false, markPrice, band: priceBand(markPrice, 300n), premiumE6: 0n,
    lastOracleSlot: 990n, oracleAgeSlots: 10n, stale: false, oiLong: 0n, oiShort: 0n, maxOi: 10_000n * E6, rawBasisLong: 0n, rawBasisShort: 0n,
    adlLong: 1_000_000_000n, adlShort: 1_000_000_000n,
    params: { imBps: 10_000n, mmBps: 2_000n, minMm: E6, tradeFeeBps: 20n, liqFeeBps: 100n, maxMoveBps: 300n, impactFeeBps: 10_000n, maxStaleness: 9_000n, exitWindow: 750n },
    ...over,
  };
}

export function position(side: "long" | "short", qty: bigint, pendingProfit = 0n): PositionView {
  return { side, qty, closeQty: qty, rawBasis: qty, pendingProfit, lastRefreshSlot: 1n };
}

export function portfolio(equity = 10_000n * E6, pos: PositionView | null = null): PortfolioView {
  return { address: PublicKey.default, owner: wallet, portfolioId: 1n, capital: equity, lockedMm: 0n, equity, initialMargin: 0n, maintenanceMargin: 0n, withdrawable: equity, position: pos };
}

export const own = (index: number, side: "bid" | "ask", price: bigint, qty: bigint): OwnOrder => ({ index, marketId: 1n, type: 0, side, price, qty, flags: 0, expirySlot: 0n });

const makerKey = Keypair.generate().publicKey, makerBook = Keypair.generate().publicKey, makerPortfolio = Keypair.generate().publicKey;
export const resting = (index: number, side: "bid" | "ask", price: bigint, qty: bigint): RestingOrder =>
  ({ book: makerBook, owner: makerKey, portfolio: makerPortfolio, index, side, price, qty, flags: 0, expirySlot: 0n });

export function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    now: T0, wallet, market: market(), portfolio: portfolio(), accountsReady: true, orders: [], walletUsdc: 0n, lamports: 100_000_000n,
    guardian: { phase: "OPEN", activeClaim: false }, feedActive: false, book: [], faucetEnabled: true, ...over,
  };
}

/** Deterministic random numbers in [0, 1) (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/** Returns the given numbers in turn, then repeats the last one. */
export const sequence = (...xs: number[]) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };
