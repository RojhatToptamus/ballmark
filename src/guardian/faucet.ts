// Test-token faucet (POST /faucet), a test facility for localnet and devnet. It mints worthless test USDC from the
// admin key (the mint authority) into the wallet's associated token account, creating that account if needed, and
// gives SOL for fees where configured: by airdrop on a local validator, from the admin key elsewhere. Grants are
// limited per wallet and per rolling hour, and recorded in data/faucet.<cluster>.json.
import fs from "fs";
import path from "path";
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createMintToInstruction } from "@solana/spl-token";
import { Chain } from "../chain.ts";
import { CLUSTER, FAUCET, IS_LOCAL } from "../config.ts";
import type { Deployment } from "../deployment.ts";
import type { FaucetInfo, FaucetResult } from "../sdk/api-types.ts";
import { associatedTokenAddress, createAssociatedTokenAccountIx } from "../sdk/token.ts";
import { RequestError } from "./request-error.ts";
import type { Store } from "./store.ts";

export interface FaucetGrant { owner: string; mint: string; at: string; usdc: string; solLamports: string; signatures: string[] }
const HOUR_MS = 3_600_000;

export class Faucet {
  private grants: FaucetGrant[];
  private pending = new Set<string>();
  private file: string;
  /** Grants are also recorded as account activity in the market's `store`. */
  constructor(private chain: Chain, private d: Deployment, private admin: Keypair, dataDir: string, private store: Store, private cfg = FAUCET) {
    this.file = path.join(dataDir, `faucet.${CLUSTER}.json`);
    this.grants = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : [];
  }

  info(): FaucetInfo {
    return { enabled: this.cfg.enabled, usdc: this.cfg.usdc.toString(), solLamports: this.cfg.solLamports.toString(), cooldownSeconds: this.cfg.cooldownSeconds };
  }

  /** Grants of this deployment's mint to `owner`, oldest first. */
  grantsTo(owner: PublicKey): FaucetGrant[] {
    const o = owner.toBase58(), mint = this.d.mint.toBase58();
    return this.grants.filter((g) => g.owner === o && g.mint === mint);
  }

  /** Seconds until `owner` may receive a grant: its own cooldown, then the global hourly limit. 0 = now. */
  private waitSeconds(owner: PublicKey, now: number): number {
    const last = this.grantsTo(owner).at(-1);
    const own = last ? Date.parse(last.at) + this.cfg.cooldownSeconds * 1000 - now : 0;
    const recent = this.grants.filter((g) => now - Date.parse(g.at) < HOUR_MS);
    const excess = recent.length + this.pending.size - this.cfg.globalPerHour; // grants that must leave the window first
    const global = excess < 0 ? 0 : excess < recent.length ? Date.parse(recent[excess].at) + HOUR_MS - now : 60_000;
    return Math.ceil(Math.max(own, global, 0) / 1000);
  }

  async grant(owner: PublicKey): Promise<FaucetResult> {
    if (!this.cfg.enabled) throw new RequestError("the test faucet is disabled on this deployment", 403);
    if (!PublicKey.isOnCurve(owner.toBytes())) throw new RequestError("owner must be a wallet address (an on-curve public key)");
    const key = owner.toBase58();
    if (this.pending.has(key)) throw new RequestError("a faucet grant for this wallet is in progress", 429, { retryAfterSeconds: 5 });
    const wait = this.waitSeconds(owner, Date.now());
    if (wait > 0) throw new RequestError(`test faucet limit reached; try again in ${wait} s`, 429, { retryAfterSeconds: wait });
    this.pending.add(key);
    try {
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIx(this.admin.publicKey, owner, this.d.mint),
        createMintToInstruction(this.d.mint, associatedTokenAddress(this.d.mint, owner), this.admin.publicKey, this.cfg.usdc),
      ];
      const sol = this.cfg.solLamports, signatures: string[] = [], slot = Number(await this.chain.slot());
      if (sol > 0n && IS_LOCAL) signatures.push(await this.chain.airdrop(owner, sol));
      if (sol > 0n && !IS_LOCAL) ixs.push(SystemProgram.transfer({ fromPubkey: this.admin.publicKey, toPubkey: owner, lamports: sol }));
      signatures.push(await this.chain.send("faucet: test USDC", ixs, [this.admin]));
      const g: FaucetGrant = { owner: key, mint: this.d.mint.toBase58(), at: new Date().toISOString(), usdc: this.cfg.usdc.toString(), solLamports: sol.toString(), signatures };
      this.grants.push(g);
      fs.writeFileSync(this.file, JSON.stringify(this.grants, null, 1));
      const signature = signatures[signatures.length - 1];
      this.store.addActivity(key, { id: `faucet:${signature}`, type: "faucet", usdc: g.usdc, solLamports: g.solLamports, signature, slot, blockTime: null });
      return { signatures, usdc: g.usdc, solLamports: g.solLamports };
    } finally { this.pending.delete(key); }
  }
}
