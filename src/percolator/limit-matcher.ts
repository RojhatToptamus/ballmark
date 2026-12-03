// Minimal instruction builders + parser for percolator-lean's LimitMatcher (not in percolator-cli 290f0e0).
// Layout and opcodes are taken from Percolator/LimitMatcher.lean and svm-runner/src/boring_tests.rs (t19).
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { MAGIC } from "./constants.js";

export const SYSVAR_INSTRUCTIONS = new PublicKey("Sysvar1nstructions1111111111111111111111111");
export const BOOK_SIZE = 896;
/** LimitBookCtx layout: MatcherReturn header and 8 quote slots (0..144), then the pinned keys and 8 order slots. */
export const BOOK_OFF = { owner: 144, percolator: 176, dex: 208, paused: 240, orders: 256, orderStride: 80 } as const;
export const MAX_ORDERS = 8;
export const ORD = { LIMIT: 0, STOP_LOSS: 1, TAKE_PROFIT: 2, TRAILING: 3, TWAP: 4 } as const;
/** Order flags. REDUCE_ONLY: the order fills only against a taker trading in mode 1 (both sides reduce).
 *  PRICE_IMPROVE: the fill price moves from the limit to the mark when the mark is better for the maker. */
export const FLAG = { POST_ONLY: 1, FOK: 2, REDUCE_ONLY: 4, PRICE_IMPROVE: 8, PAUSE_ON_RAMP: 16 } as const;
export const OCO_NONE = 0xff;
/** LimitMatcher error codes (LimitMatcher.lean LErr). They overlap with other programs' codes, so map them only
 *  for instructions of this program or for a core TradeWithMatcher that calls it. */
export const ERRORS: Record<number, string> = {
  300: "paused", 301: "noMatchingOrder", 302: "wrongCaller", 303: "badSysvar", 304: "badSlot", 305: "badOrderType", 306: "badMarket",
};
const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });

export function initBook(lm: PublicKey, a: { ctx: PublicKey; owner: PublicKey; percolator: PublicKey; dex: PublicKey }) {
  return new TransactionInstruction({ programId: lm, keys: [w(a.ctx), r(a.owner, true), r(a.percolator), r(a.dex)], data: Buffer.from([0]) });
}
export interface OrderArgs {
  slot: number; isBuy: boolean; marketId: bigint; limitPrice: bigint; qty: bigint;
  type?: number; flags?: number; ocoLink?: number; triggerPrice?: bigint; expirySlot?: bigint; paramA?: bigint;
}
export function placeOrder(lm: PublicKey, a: { ctx: PublicKey; owner: PublicKey } & OrderArgs) {
  const d = Buffer.alloc(54);
  d.writeUInt8(1, 0); d.writeUInt8(a.slot, 1); d.writeUInt8(a.type ?? ORD.LIMIT, 2); d.writeUInt8(a.isBuy ? 1 : 0, 3);
  d.writeUInt8(a.flags ?? 0, 4); d.writeUInt8(a.ocoLink ?? OCO_NONE, 5);
  d.writeBigUInt64LE(a.marketId, 6); d.writeBigUInt64LE(a.limitPrice, 14); d.writeBigUInt64LE(a.triggerPrice ?? 0n, 22);
  d.writeBigUInt64LE(a.qty, 30); d.writeBigUInt64LE(a.expirySlot ?? 0n, 38); d.writeBigUInt64LE(a.paramA ?? 0n, 46);
  return new TransactionInstruction({ programId: lm, keys: [w(a.ctx), r(a.owner, true)], data: d });
}
export function cancelOrder(lm: PublicKey, a: { ctx: PublicKey; owner: PublicKey; slot: number }) {
  return new TransactionInstruction({ programId: lm, keys: [w(a.ctx), r(a.owner, true)], data: Buffer.from([3, a.slot]) });
}
export function cancelAll(lm: PublicKey, a: { ctx: PublicKey; owner: PublicKey }) {
  return new TransactionInstruction({ programId: lm, keys: [w(a.ctx), r(a.owner, true)], data: Buffer.from([4]) });
}
/** `ocoLink`: slot of the one-cancels-other partner in the same book, OCO_NONE when there is none. */
export interface Order { slot: number; type: number; isBuy: boolean; flags: number; ocoLink: number; marketId: bigint; limitPrice: bigint; remainingQty: bigint; expirySlot: bigint }
export interface Book { owner: PublicKey; percolator: PublicKey; dex: PublicKey; paused: boolean; orders: Order[] }
/** True for an initialized book: right size and the MatcherReturn magic InitBook writes. */
export const isBook = (b: Buffer) => b.length === BOOK_SIZE && b.readUInt32LE(0) === MAGIC.MRET;
export function parseBook(b: Buffer): Book {
  if (b.length !== BOOK_SIZE) throw new Error(`LimitBookCtx: expected ${BOOK_SIZE} bytes, got ${b.length}`);
  const orders: Order[] = [];
  for (let i = 0; i < MAX_ORDERS; i++) {
    const o = BOOK_OFF.orders + i * BOOK_OFF.orderStride;
    if (b.readUInt8(o) === 0) continue;
    orders.push({ slot: i, type: b.readUInt8(o + 1), isBuy: b.readUInt8(o + 2) !== 0, flags: b.readUInt8(o + 3), ocoLink: b.readUInt8(o + 4), marketId: b.readBigUInt64LE(o + 8),
      limitPrice: b.readBigUInt64LE(o + 16), remainingQty: b.readBigUInt64LE(o + 32), expirySlot: b.readBigUInt64LE(o + 40) });
  }
  const key = (o: number) => new PublicKey(b.subarray(o, o + 32));
  return { owner: key(BOOK_OFF.owner), percolator: key(BOOK_OFF.percolator), dex: key(BOOK_OFF.dex), paused: b.readUInt8(BOOK_OFF.paused) !== 0, orders };
}
