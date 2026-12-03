// The SPL Token pieces the SDK uses, written out so that the browser build does not depend on @solana/spl-token
// (its type declarations require Node's types).
import { PublicKey, SystemProgram, TransactionInstruction, type AccountInfo } from "@solana/web3.js";

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN_ACCOUNT_SIZE = 165;

export const associatedTokenAddress = (mint: PublicKey, owner: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];

/** Associated-token-account program instruction 1 (CreateIdempotent): creates the account unless it exists. */
export function createAssociatedTokenAccountIx(payer: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: associatedTokenAddress(mint, owner), isSigner: false, isWritable: true },
      r(owner), r(mint), r(SystemProgram.programId), r(TOKEN_PROGRAM_ID)],
    data: Buffer.from([1]),
  });
}

/** Mint, owner and balance of an initialized token account; null for anything else. Layout: mint 0..32, owner
 *  32..64, amount 64..72, state byte 108 (0 = uninitialized). */
export function readTokenAccount(info: AccountInfo<Buffer> | null): { mint: PublicKey; owner: PublicKey; amount: bigint } | null {
  if (!info || !info.owner.equals(TOKEN_PROGRAM_ID) || info.data.length !== TOKEN_ACCOUNT_SIZE || info.data[108] === 0) return null;
  return { mint: new PublicKey(info.data.subarray(0, 32)), owner: new PublicKey(info.data.subarray(32, 64)), amount: info.data.readBigUInt64LE(64) };
}
