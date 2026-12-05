// Client for the two oracle programs:
//   ewma_oracle.so  upstream Percolator.EwmaOracle with one changed check (programs/patches/0002). Its program address
//                   is the market's oracle authority: no key can move the mark. `Crank` needs no signature.
//   fixing_feed.so  programs/oracle/FixingFeed.lean. Owns the price feed that the oracle reads.
import { PublicKey, TransactionInstruction, type AccountMeta } from "@solana/web3.js";

const w = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });

export const EWMA_CONFIG_SIZE = 368;
export const FEED_SIZE = 224;
/** Custom error codes of the two programs, for messages. */
export const ORACLE_ERRORS: Record<number, string> = {
  700: "oracle terminated", 704: "the market's fee settings do not allow this oracle horizon", 705: "wrong oracle authority address",
  800: "the message account is not owned by the Wormhole core program", 801: "not a posted Wormhole message with a transfer fee",
  802: "the message comes from another chain or contract", 803: "this fee, or a newer one, was already applied", 804: "the message is for another market",
  805: "the price is outside the core's range", 806: "no fixing is in progress", 807: "the market is not closed and empty",
};

/** The market's oracle authority: the oracle program's address for one configuration account. */
export const deriveOracleAuthority = (program: PublicKey, config: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("ewo"), config.toBuffer()], program);

export interface OracleAccounts { oracleProgram: PublicKey; oracleConfig: PublicKey; oracleAuthority: PublicKey; feedProgram: PublicKey; feed: PublicKey; percolator: PublicKey; market: PublicKey }

/** EwmaOracle op 0. `config` signs (a fresh account of EWMA_CONFIG_SIZE bytes owned by the oracle program). The market
 *  must already name the oracle authority. Mode "after hours": follow the feed while it is fresh, the trade premium
 *  otherwise; never terminate. `horizonSlots`: slots over which the mark consumes one full premium. */
export function initEwmaOracle(a: OracleAccounts & { bump: number; maxFeedAgeSlots: bigint; horizonSlots: bigint }): TransactionInstruction {
  const d = Buffer.alloc(72);
  d.writeUInt8(0, 0); d.writeUInt8(a.bump, 1);
  d.writeUInt8(0, 2);                         // mode: MODE_AFTER_HOURS
  d.writeUInt8(0, 3); d.writeUInt8(0, 4);     // live and settlement feed kind: Custom
  d.writeBigUInt64LE(a.maxFeedAgeSlots, 8);
  d.writeBigUInt64LE(10_000n, 16);            // maxConfBps: the feed always reports confidence 0
  d.writeBigUInt64LE(a.horizonSlots, 24);
  return new TransactionInstruction({ programId: a.oracleProgram, keys: [w(a.oracleConfig, true), r(a.oracleAuthority), r(a.percolator), r(a.market), r(a.feed)], data: d });
}
/** EwmaOracle op 1, anybody: one oracle update of the market. */
export function crank(a: OracleAccounts): TransactionInstruction {
  return new TransactionInstruction({ programId: a.oracleProgram, keys: [w(a.oracleConfig), w(a.market), r(a.feed), r(a.oracleAuthority), r(a.percolator)], data: Buffer.from([1]) });
}

/** FixingFeed op 0. `feed` signs (a fresh account of FEED_SIZE bytes owned by the feed program). */
export function initFeed(a: { feedProgram: PublicKey; feed: PublicKey; wormhole: PublicKey; market: PublicKey; admin: PublicKey; emitterChain: number; emitterAddress: Buffer }): TransactionInstruction {
  if (a.emitterAddress.length !== 32) throw new Error("the emitter address must be 32 bytes");
  const d = Buffer.alloc(48); d.writeBigUInt64LE(BigInt(a.emitterChain), 8); a.emitterAddress.copy(d, 16);
  return new TransactionInstruction({ programId: a.feedProgram, keys: [w(a.feed, true), r(a.wormhole), r(a.market), r(a.admin)], data: d });
}
/** FixingFeed op 1, anybody: apply the verified transfer fee in a posted Wormhole message. */
export function publishFee(a: OracleAccounts, postedVaa: PublicKey): TransactionInstruction {
  return new TransactionInstruction({ programId: a.feedProgram, keys: [w(a.feed), r(postedVaa)], data: Buffer.from([1]) });
}
/** FixingFeed op 2, anybody: keep a fixing in progress alive, or end it when the mark has reached the price. */
export function touchFeed(a: OracleAccounts): TransactionInstruction {
  return new TransactionInstruction({ programId: a.feedProgram, keys: [w(a.feed), r(a.market)], data: Buffer.from([2]) });
}
/** FixingFeed op 3, admin: the opening price of a closed market without positions. */
export function openPrice(a: OracleAccounts, admin: PublicKey, price: bigint): TransactionInstruction {
  const d = Buffer.alloc(16); d.writeUInt8(3, 0); d.writeBigUInt64LE(price, 8);
  return new TransactionInstruction({ programId: a.feedProgram, keys: [w(a.feed), r(a.market), r(admin, true)], data: d });
}

export interface Feed {
  price: bigint; publishSlot: bigint;
  wormhole: PublicKey; emitterChain: number; emitterAddress: Buffer; market: PublicKey; admin: PublicKey;
  /** UMA assertion of the last fee applied, hex; null after an opening price. */
  assertionId: string | null;
  assertedAt: bigint;
  /** A price was set and the mark has not been confirmed at it yet. */
  active: boolean;
  fixings: bigint;
}
export function parseFeed(d: Buffer): Feed {
  if (d.length !== FEED_SIZE || d.subarray(0, 4).toString() !== "FEED") throw new Error("not a fixing feed account");
  const id = d.subarray(160, 192);
  return {
    price: d.readBigUInt64LE(8), publishSlot: d.readBigUInt64LE(24),
    wormhole: new PublicKey(d.subarray(32, 64)), emitterAddress: Buffer.from(d.subarray(64, 96)), market: new PublicKey(d.subarray(96, 128)), admin: new PublicKey(d.subarray(128, 160)),
    assertionId: id.every((b) => b === 0) ? null : `0x${id.toString("hex")}`,
    emitterChain: Number(d.readBigUInt64LE(192)), assertedAt: d.readBigUInt64LE(200), active: d.readBigUInt64LE(208) === 1n, fixings: d.readBigUInt64LE(216),
  };
}
/** Payload of the Wormhole message that TransferFeeOracle.publish sends (evm/src/TransferFeeOracle.sol). */
export interface FeePayload { market: PublicKey; feeEur: bigint; assertedAt: bigint; assertionId: string }
export function encodeFeePayload(p: FeePayload): Buffer {
  const b = Buffer.alloc(81); b.writeUInt8(1, 0); p.market.toBuffer().copy(b, 1); b.writeBigUInt64BE(p.feeEur, 33); b.writeBigUInt64BE(p.assertedAt, 41); Buffer.from(p.assertionId.slice(2), "hex").copy(b, 49);
  return b;
}
export function decodeFeePayload(b: Buffer): FeePayload {
  if (b.length !== 81 || b[0] !== 1) throw new Error("not a transfer-fee payload");
  return { market: new PublicKey(b.subarray(1, 33)), feeEur: b.readBigUInt64BE(33), assertedAt: b.readBigUInt64BE(41), assertionId: `0x${b.subarray(49, 81).toString("hex")}` };
}
