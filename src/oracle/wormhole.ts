// Wormhole on the Solana side: a signed message (VAA) is verified and stored by the Wormhole core program. Anybody
// can do this; the content cannot be changed without breaking the guardian signatures. Instruction layouts are those
// of the core bridge program (github.com/wormhole-foundation/wormhole, solana/bridge).
import { Keypair, PublicKey, Secp256k1Program, SystemProgram, SYSVAR_CLOCK_PUBKEY, SYSVAR_INSTRUCTIONS_PUBKEY, SYSVAR_RENT_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { keccak256 } from "ethers";
import type { Chain } from "../chain.ts";

export interface Vaa {
  guardianSetIndex: number; signatures: { index: number; signature: Buffer }[];
  timestamp: number; nonce: number; emitterChain: number; emitterAddress: Buffer; sequence: bigint; consistencyLevel: number; payload: Buffer;
  /** keccak256 of the signed part. The guardians sign keccak256 of this. */
  hash: Buffer;
}
export function parseVaa(raw: Buffer): Vaa {
  if (raw[0] !== 1) throw new Error("unsupported VAA version");
  const n = raw[5], body = raw.subarray(6 + 66 * n);
  if (body.length < 51) throw new Error("truncated VAA");
  return {
    guardianSetIndex: raw.readUInt32BE(1),
    signatures: Array.from({ length: n }, (_, i) => ({ index: raw[6 + 66 * i], signature: Buffer.from(raw.subarray(7 + 66 * i, 72 + 66 * i)) })),
    timestamp: body.readUInt32BE(0), nonce: body.readUInt32BE(4), emitterChain: body.readUInt16BE(8), emitterAddress: Buffer.from(body.subarray(10, 42)),
    sequence: body.readBigUInt64BE(42), consistencyLevel: body[50], payload: Buffer.from(body.subarray(51)),
    hash: Buffer.from(keccak256(body).slice(2), "hex"),
  };
}
/** The signed part of a VAA. */
export function vaaBody(v: Pick<Vaa, "timestamp" | "nonce" | "emitterChain" | "emitterAddress" | "sequence" | "consistencyLevel" | "payload">): Buffer {
  const h = Buffer.alloc(51);
  h.writeUInt32BE(v.timestamp, 0); h.writeUInt32BE(v.nonce, 4); h.writeUInt16BE(v.emitterChain, 8); v.emitterAddress.copy(h, 10); h.writeBigUInt64BE(v.sequence, 42); h.writeUInt8(v.consistencyLevel, 50);
  return Buffer.concat([h, v.payload]);
}

const u32be = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
export const guardianSetAddress = (wormhole: PublicKey, index: number) => PublicKey.findProgramAddressSync([Buffer.from("GuardianSet"), u32be(index)], wormhole)[0];
export const bridgeAddress = (wormhole: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("Bridge")], wormhole)[0];
export const postedVaaAddress = (wormhole: PublicKey, hash: Buffer) => PublicKey.findProgramAddressSync([Buffer.from("PostedVAA"), hash], wormhole)[0];
const ro = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });

/** The native secp256k1 instruction that checks `sigs` over `hash` for the guardians' Ethereum addresses. `ixIndex`:
 *  position of this instruction in its transaction. */
function secpIx(sigs: Buffer[], addresses: Buffer[], hash: Buffer, ixIndex: number): TransactionInstruction {
  const n = sigs.length, sigAt = 1 + 11 * n, addrAt = sigAt + 65 * n, msgAt = addrAt + 20 * n, d = Buffer.alloc(msgAt + 32);
  d.writeUInt8(n, 0);
  for (let i = 0; i < n; i++) {
    const o = 1 + 11 * i;
    d.writeUInt16LE(sigAt + 65 * i, o); d.writeUInt8(ixIndex, o + 2); d.writeUInt16LE(addrAt + 20 * i, o + 3); d.writeUInt8(ixIndex, o + 5);
    d.writeUInt16LE(msgAt, o + 6); d.writeUInt16LE(32, o + 8); d.writeUInt8(ixIndex, o + 10);
    sigs[i].copy(d, sigAt + 65 * i); addresses[i].copy(d, addrAt + 20 * i);
  }
  hash.copy(d, msgAt);
  return new TransactionInstruction({ programId: Secp256k1Program.programId, keys: [], data: d });
}

/** Have the Wormhole core program verify `raw` and store it. Returns the posted-message account (the same address
 *  for the same message, whoever posts it). The admin key only pays; it has no say over the content. */
export async function postVaa(chain: Chain, wormhole: PublicKey, raw: Buffer): Promise<PublicKey> {
  const v = parseVaa(raw), posted = postedVaaAddress(wormhole, v.hash);
  if (await chain.conn.getAccountInfo(posted, "confirmed")) return posted; // somebody posted it already
  const guardianSet = guardianSetAddress(wormhole, v.guardianSetIndex), set = await chain.data(guardianSet);
  const keys = Array.from({ length: set.readUInt32LE(4) }, (_, i) => Buffer.from(set.subarray(8 + 20 * i, 28 + 20 * i)));
  const signatureSet = Keypair.generate(), payer = chain.payer.publicKey;
  for (let at = 0; at < v.signatures.length; at += 7) {
    const batch = v.signatures.slice(at, at + 7), slots = Buffer.alloc(20, 0xff);
    slots.writeUInt8(7, 0); // instruction: VerifySignatures; then for each of the 19 guardians its place in the batch, or -1
    batch.forEach((s, j) => slots.writeInt8(j, 1 + s.index));
    // Chain.send puts one compute-budget instruction first, so the secp256k1 instruction is number 1. The core
    // program reads the instruction right before its own.
    await chain.send("wormhole: verify signatures", [
      secpIx(batch.map((s) => s.signature), batch.map((s) => keys[s.index]), v.hash, 1),
      new TransactionInstruction({ programId: wormhole, data: slots, keys: [
        { pubkey: payer, isSigner: true, isWritable: true }, ro(guardianSet), { pubkey: signatureSet.publicKey, isSigner: true, isWritable: true },
        ro(SYSVAR_INSTRUCTIONS_PUBKEY), ro(SYSVAR_RENT_PUBKEY), ro(SystemProgram.programId) ] }),
    ], [signatureSet]);
  }
  const head = Buffer.alloc(56); // instruction PostVAA, VAA version, then the message header in little-endian
  head.writeUInt8(2, 0); head.writeUInt8(1, 1); head.writeUInt32LE(v.guardianSetIndex, 2); head.writeUInt32LE(v.timestamp, 6); head.writeUInt32LE(v.nonce, 10);
  head.writeUInt16LE(v.emitterChain, 14); v.emitterAddress.copy(head, 16); head.writeBigUInt64LE(v.sequence, 48);
  const tail = Buffer.alloc(5); tail.writeUInt8(v.consistencyLevel, 0); tail.writeUInt32LE(v.payload.length, 1);
  await chain.send("wormhole: post message", [new TransactionInstruction({ programId: wormhole, data: Buffer.concat([head, tail, v.payload]), keys: [
    ro(guardianSet), ro(bridgeAddress(wormhole)), ro(signatureSet.publicKey), { pubkey: posted, isSigner: false, isWritable: true },
    { pubkey: payer, isSigner: true, isWritable: true }, ro(SYSVAR_CLOCK_PUBKEY), ro(SYSVAR_RENT_PUBKEY), ro(SystemProgram.programId) ] })]);
  return posted;
}

/** Where signed messages come from. */
export interface VaaSource { fetch(emitterChain: number, emitterAddress: Buffer, sequence: bigint): Promise<Buffer | null> }
/** The public Wormholescan API: the guardians' signed message, once they have observed the EVM transaction. */
export class WormholescanSource implements VaaSource {
  constructor(private api: string) {}
  async fetch(emitterChain: number, emitterAddress: Buffer, sequence: bigint): Promise<Buffer | null> {
    const res = await fetch(`${this.api.replace(/\/$/, "")}/api/v1/vaas/${emitterChain}/${emitterAddress.toString("hex")}/${sequence}`, { signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Wormholescan answered HTTP ${res.status}`);
    const vaa = ((await res.json()) as { data?: { vaa?: string } }).data?.vaa;
    return vaa ? Buffer.from(vaa, "base64") : null;
  }
}
