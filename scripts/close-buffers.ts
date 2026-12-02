// Reclaim SOL from upgradeable-loader buffer accounts left behind by interrupted deployments.
// Closes every buffer whose authority is the admin key. Usage: pnpm tsx scripts/close-buffers.ts
import { PublicKey, TransactionInstruction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { ADMIN_KEYPAIR, IS_LOCAL, RPC } from "../src/config.ts";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
// Buffer layout: u32 tag (1 = Buffer), Option<Pubkey> authority (1 + 32 bytes), then the program bytes.
const buffers = await chain.conn.getProgramAccounts(LOADER, { dataSlice: { offset: 0, length: 0 }, filters: [{ memcmp: { offset: 0, bytes: "2" } }, { memcmp: { offset: 5, bytes: admin.publicKey.toBase58() } }] });
if (!buffers.length) console.log("no buffer accounts owned by the admin key");
for (const b of buffers) {
  const d = Buffer.alloc(4); d.writeUInt32LE(5, 0); // Close
  const sig = await chain.send("loader: close buffer", [new TransactionInstruction({ programId: LOADER, keys: [
    { pubkey: b.pubkey, isSigner: false, isWritable: true }, { pubkey: admin.publicKey, isSigner: false, isWritable: true }, { pubkey: admin.publicKey, isSigner: true, isWritable: false }], data: d })]);
  console.log(`closed ${b.pubkey.toBase58()} (+${b.account.lamports / LAMPORTS_PER_SOL} SOL) ${sig}`);
}
