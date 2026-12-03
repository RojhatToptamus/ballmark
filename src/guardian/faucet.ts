// Test-token faucet (POST /faucet), a test facility for localnet and devnet. It mints worthless test USDC from the
// admin key (the mint authority) into the wallet's associated token account, creating that account if needed, and
// gives SOL for fees: by airdrop on a local validator; elsewhere from the admin key, once per wallet, only to a
// wallet with almost no SOL, and never below the admin's reserve. Grants are limited per wallet, per client address
// (an IPv6 client by its /64 network) and per rolling hour, and recorded in data/faucet.<cluster>.json. Grants run one
// at a time, so that every check sees the grants before it.
import fs from "fs";
import net from "net";
import path from "path";
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createMintToInstruction } from "@solana/spl-token";
import { Chain } from "../chain.ts";
import { writeFileAtomic } from "../files.ts";
import { CLUSTER, FAUCET, IS_LOCAL } from "../config.ts";
import type { Deployment } from "../deployment.ts";
import type { FaucetInfo, FaucetResult, FaucetSolSkipped } from "../sdk/api-types.ts";
import { associatedTokenAddress, createAssociatedTokenAccountIx } from "../sdk/token.ts";
import { RequestError } from "./request-error.ts";
import type { Store } from "./store.ts";

export interface FaucetGrant { owner: string; mint: string; at: string; usdc: string; solLamports: string; signatures: string[]; ip?: string }
const HOUR_MS = 3_600_000;

/** Fee of one faucet transaction (one signature). */
export const GRANT_FEE_LAMPORTS = 5_000n;

/** The key under which grants of one client are counted: an IPv4 address as it is, an IPv6 address by its /64 network
 *  (a client can usually choose any address inside its /64). */
export function addressKey(ip: string): string {
  const a = ip.replace(/%.*$/, "").replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, "$1");
  if (!net.isIPv6(a)) return a;
  const [head, tail] = a.split("::");
  const part = (s: string | undefined) => (s ? s.split(":") : []).flatMap((h) => {
    if (!h.includes(".")) return [h];
    const [w, x, y, z] = h.split(".").map(Number); // an embedded IPv4 address is two groups
    return [((w << 8) | x).toString(16), ((y << 8) | z).toString(16)];
  });
  const h = part(head), t = part(tail), groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export type SolSkipped = FaucetSolSkipped;
/** How much SOL one grant includes, and why none when it is zero. On localnet SOL is airdropped without these rules.
 *  `baseCostLamports`: what the admin pays for the grant without the SOL part (token-account rent and the fee). */
export function solGrant(i: { local: boolean; drip: bigint; receivedBefore: boolean; walletLamports: bigint; adminLamports: bigint; baseCostLamports?: bigint; solGrantsLastHour: number; cfg: Pick<typeof FAUCET, "solOnlyBelowLamports" | "adminReserveLamports" | "solPerHour"> }): { lamports: bigint; skipped: SolSkipped | null } {
  const none = (skipped: SolSkipped) => ({ lamports: 0n, skipped });
  if (i.drip === 0n) return none("disabled");
  if (i.local) return { lamports: i.drip, skipped: null };
  if (i.solGrantsLastHour >= i.cfg.solPerHour) return none("hourly_cap");
  if (i.adminLamports - (i.baseCostLamports ?? 0n) - i.drip < i.cfg.adminReserveLamports) return none("admin_reserve");
  if (i.receivedBefore) return none("already_received");
  if (i.walletLamports >= i.cfg.solOnlyBelowLamports) return none("wallet_has_sol");
  return { lamports: i.drip, skipped: null };
}

export class Faucet {
  private grants: FaucetGrant[];
  /** Wallets with a grant queued or in progress. */
  private pending = new Set<string>();
  /** The grant in progress; the next one starts when it ends. */
  private queue: Promise<unknown> = Promise.resolve();
  private file: string;
  private reserveWarned = false;
  /** Grants are also recorded as account activity in the market's `store`. */
  constructor(private chain: Chain, private d: Deployment, private admin: Keypair, dataDir: string, private store: Store, private cfg = FAUCET) {
    this.file = path.join(dataDir, `faucet.${CLUSTER}.json`);
    this.grants = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : [];
  }

  private lastHour = (now: number) => this.grants.filter((g) => now - Date.parse(g.at) < HOUR_MS);
  private solGrantsLastHour = (now: number) => this.lastHour(now).filter((g) => g.solLamports !== "0").length;

  /** `solLamports` is what a grant includes now: 0 when the SOL part is off (hourly cap or admin reserve). */
  async info(): Promise<FaucetInfo> {
    const adminLamports = IS_LOCAL ? 0n : BigInt(await this.chain.conn.getBalance(this.admin.publicKey, "confirmed"));
    const sol = solGrant({ local: IS_LOCAL, drip: this.cfg.solLamports, receivedBefore: false, walletLamports: 0n, adminLamports, solGrantsLastHour: this.solGrantsLastHour(Date.now()), cfg: this.cfg });
    return { enabled: this.cfg.enabled, usdc: this.cfg.usdc.toString(), solLamports: sol.lamports.toString(), cooldownSeconds: this.cfg.cooldownSeconds };
  }

  /** Grants of this deployment's mint to `owner`, oldest first. */
  grantsTo(owner: PublicKey): FaucetGrant[] {
    const o = owner.toBase58(), mint = this.d.mint.toBase58();
    return this.grants.filter((g) => g.owner === o && g.mint === mint);
  }

  /** Seconds until a grant to `owner` from the client `ip` is allowed: the wallet's cooldown, the client's hourly
   *  limit (none when `perIpPerHour` is 0) and the hourly limit of all grants. 0 = now. */
  waitSeconds(owner: PublicKey, ip: string, now: number): number {
    const last = this.grantsTo(owner).at(-1);
    const own = last ? Date.parse(last.at) + this.cfg.cooldownSeconds * 1000 - now : 0;
    /** Time until enough of `recent` (oldest first) leave the hour that one more grant fits under `limit`. */
    const window = (recent: FaucetGrant[], limit: number) => {
      const excess = recent.length - limit;
      return excess < 0 ? 0 : Date.parse(recent[excess].at) + HOUR_MS - now;
    };
    const recent = this.lastHour(now), client = addressKey(ip);
    const global = window(recent, this.cfg.globalPerHour);
    const perIp = this.cfg.perIpPerHour > 0 ? window(recent.filter((g) => g.ip !== undefined && addressKey(g.ip) === client), this.cfg.perIpPerHour) : 0;
    return Math.ceil(Math.max(own, global, perIp, 0) / 1000);
  }

  async grant(owner: PublicKey, ip: string): Promise<FaucetResult> {
    if (!this.cfg.enabled) throw new RequestError("the test faucet is disabled on this deployment", 403);
    if (!PublicKey.isOnCurve(owner.toBytes())) throw new RequestError("owner must be a wallet address (an on-curve public key)");
    const key = owner.toBase58();
    if (this.pending.has(key)) throw new RequestError("a faucet grant for this wallet is in progress", 429, { retryAfterSeconds: 5 });
    this.pending.add(key);
    const run = this.queue.then(() => this.grantNow(owner, addressKey(ip)));
    this.queue = run.catch(() => {});
    try { return await run; } finally { this.pending.delete(key); }
  }

  /** One grant; runs only while no other grant runs. */
  private async grantNow(owner: PublicKey, ip: string): Promise<FaucetResult> {
    const key = owner.toBase58();
    const wait = this.waitSeconds(owner, ip, Date.now());
    if (wait > 0) throw new RequestError(`test faucet limit reached; try again in ${wait} s`, 429, { retryAfterSeconds: wait });
    const ata = associatedTokenAddress(this.d.mint, owner);
    const [slot, walletLamports, adminLamports, ataInfo] = await Promise.all([this.chain.slot(), this.chain.conn.getBalance(owner, "confirmed"),
      this.chain.conn.getBalance(this.admin.publicKey, "confirmed"), this.chain.conn.getAccountInfo(ata, "confirmed")]);
    // the admin pays the token account's rent when the account is new, and the fee
    const rent = ataInfo ? 0n : BigInt(await this.chain.conn.getMinimumBalanceForRentExemption(165, "confirmed"));
    const baseCost = rent + GRANT_FEE_LAMPORTS;
    if (!IS_LOCAL && BigInt(adminLamports) - baseCost < this.cfg.adminReserveLamports)
      throw new RequestError("the test faucet is paused: the admin balance is at its reserve, which the guardian needs for its own transactions", 503, { retryAfterSeconds: 3600 });
    const sol = solGrant({ local: IS_LOCAL, drip: this.cfg.solLamports, receivedBefore: this.grants.some((g) => g.owner === key && g.solLamports !== "0"),
      walletLamports: BigInt(walletLamports), adminLamports: BigInt(adminLamports), baseCostLamports: baseCost, solGrantsLastHour: this.solGrantsLastHour(Date.now()), cfg: this.cfg });
    if (sol.skipped === "admin_reserve" && !this.reserveWarned) {
      this.reserveWarned = true;
      console.error(`[faucet] no SOL grants: the admin balance ${adminLamports / 1e9} SOL is at its reserve of ${Number(this.cfg.adminReserveLamports) / 1e9} SOL; test USDC is still given`);
    }
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIx(this.admin.publicKey, owner, this.d.mint),
      createMintToInstruction(this.d.mint, ata, this.admin.publicKey, this.cfg.usdc),
    ];
    const signatures: string[] = [];
    if (sol.lamports > 0n && IS_LOCAL) signatures.push(await this.chain.airdrop(owner, sol.lamports));
    if (sol.lamports > 0n && !IS_LOCAL) ixs.push(SystemProgram.transfer({ fromPubkey: this.admin.publicKey, toPubkey: owner, lamports: sol.lamports }));
    signatures.push(await this.chain.send("faucet: test USDC", ixs, [this.admin]));
    const g: FaucetGrant = { owner: key, mint: this.d.mint.toBase58(), at: new Date().toISOString(), usdc: this.cfg.usdc.toString(), solLamports: sol.lamports.toString(), signatures, ip };
    this.grants.push(g);
    writeFileAtomic(this.file, JSON.stringify(this.grants, null, 1));
    const signature = signatures[signatures.length - 1];
    this.store.addActivity(key, { id: `faucet:${signature}`, type: "faucet", usdc: g.usdc, solLamports: g.solLamports, signature, slot: Number(slot), blockTime: null });
    return { signatures, usdc: g.usdc, solLamports: g.solLamports, solSkipped: sol.skipped };
  }
}
