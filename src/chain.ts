// RPC plumbing: transactions, account reads, program deployment with the upgradeable loader.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction,
  SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY, ComputeBudgetProgram,
} from "@solana/web3.js";
import { getAccount } from "@solana/spl-token";
import * as L from "./percolator/index.ts";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const loadKeypair = (file: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
/** Load the admin keypair. On a local validator a missing file is created; elsewhere it must already exist. */
export function loadAdminKeypair(file: string, isLocal: boolean): Keypair {
  if (!fs.existsSync(file)) {
    if (!isLocal) throw new Error(`admin keypair ${file} not found; set ADMIN_KEYPAIR to a funded keypair file`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  }
  return loadKeypair(file);
}

export class TxError extends Error {
  constructor(public label: string, public code: number | null, public detail: string) {
    super(`${label}: ${code !== null ? `${code} ${L.leanErrorName(code)}` : detail}`);
  }
}
const customCode = (s: string): number | null => { const m = /custom program error: 0x([0-9a-f]+)/i.exec(s) ?? /"Custom":\s*(\d+)/.exec(s); return m ? (m[0].includes("0x") ? parseInt(m[1], 16) : Number(m[1])) : null; };

export class Chain {
  conn: Connection;
  /** every confirmed transaction, in order — the evidence trail of a run */
  log: { label: string; sig: string }[] = [];
  /** `maxRps` > 0 spaces out all HTTP RPC requests (public devnet endpoints rate-limit aggressively). */
  constructor(rpc: string, public payer: Keypair, maxRps = Number(process.env.RPC_MAX_RPS ?? 0)) {
    let next = 0;
    const throttled: typeof fetch = async (input, init) => {
      const now = Date.now(), at = Math.max(now, next);
      next = at + 1000 / maxRps;
      if (at > now) await sleep(at - now);
      const res = await fetch(input, init);
      if (res.status !== 200 && process.env.RPC_DEBUG) {
        let method = "?"; try { method = JSON.parse(String((init as any)?.body)).method; } catch { /* batch or non-JSON */ }
        console.error(`[rpc] ${method} → HTTP ${res.status} ${[...res.headers.entries()].filter(([k]) => /ratelimit|retry/.test(k)).map(([k, v]) => `${k}=${v}`).join(" ")}`);
      }
      return res;
    };
    this.conn = new Connection(rpc, maxRps > 0 ? { commitment: "confirmed", fetch: throttled as any } : "confirmed");
  }

  async send(label: string, ixs: TransactionInstruction[], signers: Keypair[] = [], cu = 600_000): Promise<string> {
    const all = [ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs];
    const uniq = [this.payer, ...signers.filter((s) => !s.publicKey.equals(this.payer.publicKey))];
    for (let attempt = 0; ; attempt++) {
      try {
        const sig = await sendAndConfirmTransaction(this.conn, new Transaction().add(...all), uniq, { commitment: "confirmed", maxRetries: 5 });
        this.log.push({ label, sig });
        return sig;
      } catch (e) {
        const msg = String((e as Error).message ?? e);
        if (attempt < 8 && /block height exceeded|Blockhash not found|timed out|429|fetch failed|expired/i.test(msg)) { await sleep(/429/.test(msg) ? 5_000 : 800); continue; }
        throw new TxError(label, customCode(msg), msg.slice(0, 400));
      }
    }
  }
  /** Simulate only. Returns null when the transaction would succeed, otherwise the custom error code (or -1). */
  async simulate(ixs: TransactionInstruction[], signers: Keypair[] = []): Promise<number | null> {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ...ixs);
    tx.feePayer = this.payer.publicKey; tx.recentBlockhash = (await this.conn.getLatestBlockhash("confirmed")).blockhash;
    tx.sign(this.payer, ...signers.filter((s) => !s.publicKey.equals(this.payer.publicKey)));
    const err = (await this.conn.simulateTransaction(tx)).value.err as any;
    if (!err) return null;
    return err?.InstructionError?.[1]?.Custom ?? -1;
  }
  /** Wait until `sig` is confirmed, polling getSignatureStatuses (no websocket). */
  async confirm(sig: string, timeoutMs = 60_000): Promise<void> {
    for (const t0 = Date.now(); ; await sleep(400)) {
      const st = (await this.conn.getSignatureStatuses([sig])).value[0];
      if (st?.err) { const msg = JSON.stringify(st.err); throw new TxError("confirm", customCode(msg), msg); }
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return;
      if (Date.now() - t0 > timeoutMs) throw new Error(`transaction ${sig} was not confirmed within ${timeoutMs / 1000} s`);
    }
  }
  /** Local validator only: SOL from the validator's faucet. */
  async airdrop(to: PublicKey, lamports: bigint): Promise<string> {
    const sig = await this.conn.requestAirdrop(to, Number(lamports));
    await this.confirm(sig);
    return sig;
  }
  async data(k: PublicKey): Promise<Buffer> {
    const a = await this.conn.getAccountInfo(k, "confirmed");
    if (!a) throw new Error(`account ${k.toBase58()} not found`);
    return a.data;
  }
  slot = async () => BigInt(await this.conn.getSlot("confirmed"));
  async waitSlots(n: number) { const s = await this.conn.getSlot("confirmed"); while ((await this.conn.getSlot("confirmed")) < s + n) await sleep(200); }
  async waitUntilSlot(target: bigint) { while ((await this.slot()) < target) await sleep(200); }
  tokenBalance = async (k: PublicKey) => (await getAccount(this.conn, k, "confirmed")).amount;
  async newAccount(owner: PublicKey, size: number, label = "createAccount"): Promise<PublicKey> {
    const kp = Keypair.generate();
    await this.send(label, [SystemProgram.createAccount({ fromPubkey: this.payer.publicKey, newAccountPubkey: kp.publicKey, lamports: await this.conn.getMinimumBalanceForRentExemption(size), space: size, programId: owner })], [kp]);
    return kp.publicKey;
  }
  /** All accounts of `program` with exactly `size` bytes. */
  async accountsBySize(program: PublicKey, size: number): Promise<{ pubkey: PublicKey; data: Buffer }[]> {
    const r = await this.conn.getProgramAccounts(program, { commitment: "confirmed", filters: [{ dataSize: size }] });
    return r.map((x) => ({ pubkey: x.pubkey, data: x.account.data }));
  }

  /** Deploy an ELF under a fresh program id with the upgradeable loader (no Solana CLI needed).
   *  `resumeFile` records the buffer and program keys and the write progress, so an interrupted deployment
   *  continues instead of paying for a second buffer. It holds secret keys; keep it out of version control. */
  async deploy(elfPath: string, resumeFile?: string): Promise<{ programId: PublicKey; sig: string }> {
    const elf = fs.readFileSync(elfPath), payer = this.payer;
    const sha = crypto.createHash("sha256").update(elf).digest("hex");
    let st: { sha: string; buffer: number[]; program: number[]; created: boolean; written: number } | null = null;
    if (resumeFile && fs.existsSync(resumeFile)) { st = JSON.parse(fs.readFileSync(resumeFile, "utf8")); if (st!.sha !== sha) st = null; }
    if (!st) st = { sha, buffer: [...Keypair.generate().secretKey], program: [...Keypair.generate().secretKey], created: false, written: 0 };
    const persist = () => { if (resumeFile) { fs.mkdirSync(path.dirname(resumeFile), { recursive: true }); fs.writeFileSync(resumeFile, JSON.stringify(st), { mode: 0o600 }); } };
    const buffer = Keypair.fromSecretKey(Uint8Array.from(st.buffer)), program = Keypair.fromSecretKey(Uint8Array.from(st.program));
    persist();
    const bufSize = 37 + elf.length;
    if (!st.created) {
      const init = Buffer.alloc(4); init.writeUInt32LE(0, 0);
      await this.send("loader: buffer", [
        SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: buffer.publicKey, lamports: await this.conn.getMinimumBalanceForRentExemption(bufSize), space: bufSize, programId: LOADER }),
        new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: buffer.publicKey, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: init }),
      ], [buffer]);
      st.created = true; persist();
    }
    const CHUNK = 900, PAR = Number(process.env.DEPLOY_PARALLEL ?? 8);
    const writeIx = (off: number) => {
      const part = elf.subarray(off, Math.min(off + CHUNK, elf.length));
      const d = Buffer.alloc(16 + part.length);
      d.writeUInt32LE(1, 0); d.writeUInt32LE(off, 4); d.writeBigUInt64LE(BigInt(part.length), 8); part.copy(d, 16);
      return new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: buffer.publicKey, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: true, isWritable: false }], data: d });
    };
    const offsets: number[] = []; for (let o = st.written; o < elf.length; o += CHUNK) offsets.push(o);
    const keep = this.log.length;
    for (let i = 0; i < offsets.length; i += PAR) {
      await Promise.all(offsets.slice(i, i + PAR).map((o) => this.send("loader: write", [writeIx(o)])));
      st.written = Math.min(offsets[Math.min(i + PAR, offsets.length) - 1] + CHUNK, elf.length); persist();
    }
    this.log.length = keep; // the write transactions are not interesting evidence
    if (!(await this.data(buffer.publicKey)).subarray(37).equals(elf)) throw new Error("buffer content differs from the ELF");
    const [programData] = PublicKey.findProgramAddressSync([program.publicKey.toBuffer()], LOADER);
    const d = Buffer.alloc(12); d.writeUInt32LE(2, 0); d.writeBigUInt64LE(BigInt(elf.length), 4);
    const sig = await this.send(`deploy ${elfPath.split("/").pop()}`, [
      SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: program.publicKey, lamports: await this.conn.getMinimumBalanceForRentExemption(36), space: 36, programId: LOADER }),
      new TransactionInstruction({ programId: LOADER, keys: [
        { pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: programData, isSigner: false, isWritable: true },
        { pubkey: program.publicKey, isSigner: false, isWritable: true }, { pubkey: buffer.publicKey, isSigner: false, isWritable: true },
        { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false }, { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      ], data: d }),
    ], [program], 1_400_000);
    if (resumeFile) fs.rmSync(resumeFile, { force: true });
    return { programId: program.publicKey, sig };
  }
}
