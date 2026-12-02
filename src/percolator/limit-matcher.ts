// Minimal instruction builders + parser for percolator-lean's LimitMatcher (not in percolator-cli 290f0e0).
// Layout and opcodes are taken from Percolator/LimitMatcher.lean and svm-runner/src/boring_tests.rs (t19).
import { PublicKey, TransactionInstruction } from "@solana/web3.js";

export const SYSVAR_INSTRUCTIONS = new PublicKey("Sysvar1nstructions1111111111111111111111111");
export const BOOK_SIZE = 896;
export const ORD = { LIMIT: 0, STOP_LOSS: 1, TAKE_PROFIT: 2, TRAILING: 3, TWAP: 4 } as const;
export const FLAG = { POST_ONLY: 1, FOK: 2, REDUCE_ONLY: 4, PRICE_IMPROVE: 8, PAUSE_ON_RAMP: 16 } as const;
export const OCO_NONE = 0xff;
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
export interface Order { slot: number; type: number; isBuy: boolean; flags: number; marketId: bigint; limitPrice: bigint; remainingQty: bigint; expirySlot: bigint }
export interface Book { owner: PublicKey; percolator: PublicKey; dex: PublicKey; paused: boolean; orders: Order[] }
export function parseBook(b: Buffer): Book {
  if (b.length !== BOOK_SIZE) throw new Error(`LimitBookCtx: expected ${BOOK_SIZE} bytes, got ${b.length}`);
  const orders: Order[] = [];
  for (let i = 0; i < 8; i++) {
    const o = 256 + i * 80;
    if (b.readUInt8(o) === 0) continue;
    orders.push({ slot: i, type: b.readUInt8(o + 1), isBuy: b.readUInt8(o + 2) !== 0, flags: b.readUInt8(o + 3), marketId: b.readBigUInt64LE(o + 8),
      limitPrice: b.readBigUInt64LE(o + 16), remainingQty: b.readBigUInt64LE(o + 32), expirySlot: b.readBigUInt64LE(o + 40) });
  }
  return { owner: new PublicKey(b.subarray(144, 176)), percolator: new PublicKey(b.subarray(176, 208)), dex: new PublicKey(b.subarray(208, 240)), paused: b.readUInt8(240) !== 0, orders };
}
