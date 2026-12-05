// percolator-lean client pieces vendored from percolator-cli 290f0e0 (constants, parsers, instruction builders),
// plus the instructions added by our core patches C2 (Reopen) and C4 (SetMaxOi).
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
export * from "./constants.js";
export * from "./parsers.js";
export * from "./instructions.js";
export * as LM from "./limit-matcher.js";

const IX_UPDATE_MARKET_AUTH = 3;
const adminKeys = (market: PublicKey, admin: PublicKey) => [{ pubkey: market, isSigner: false, isWritable: true }, { pubkey: admin, isSigner: true, isWritable: false }];

/** Patch C2: a fully wound-down, empty market becomes Active again. */
export function reopenMarket(p: PublicKey, a: { market: PublicKey; admin: PublicKey }) {
  return new TransactionInstruction({ programId: p, keys: adminKeys(a.market, a.admin), data: Buffer.from([IX_UPDATE_MARKET_AUTH, 2]) });
}
/** Patch C4: maxOi at any time. maxOi = 1 blocks new positions, except one of 1 raw unit on an empty market. */
export function setMaxOi(p: PublicKey, a: { market: PublicKey; admin: PublicKey; maxOi: bigint }) {
  const d = Buffer.alloc(10); d.writeUInt8(IX_UPDATE_MARKET_AUTH, 0); d.writeUInt8(3, 1); d.writeBigUInt64LE(a.maxOi, 2);
  return new TransactionInstruction({ programId: p, keys: adminKeys(a.market, a.admin), data: d });
}
/** Append markets as trailing read-only accounts (needed by WithdrawCollateral when the portfolio has open legs). */
export function appendLegMarkets(ix: TransactionInstruction, markets: PublicKey[]): TransactionInstruction {
  const present = new Set(ix.keys.map((k) => k.pubkey.toBase58()));
  const add = markets.filter((m) => !present.has(m.toBase58()) && present.add(m.toBase58()));
  if (!add.length) return ix;
  return new TransactionInstruction({ programId: ix.programId, data: ix.data, keys: [...ix.keys, ...add.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }))] });
}
/** Market.deficitMode (u8 at offset 5; not exposed by the vendored parser). */
export const deficitMode = (marketData: Buffer) => marketData[5] !== 0;
