// RPC plumbing for the operator side (admin key as fee payer): transactions through the SDK's polling send, account
// reads, program deployment with the upgradeable loader.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction, SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY,
  type GetProgramAccountsFilter,
} from "@solana/web3.js";
import { keypairSigner, sendAndConfirm, simulate, type WalletSigner } from "./sdk/transactions.ts";
import { failoverConnection, rpcEndpoint, rpcFailover, rpcFetch, type RpcEndpoint, type RpcFailover } from "./sdk/rpc.ts";
import { TxFailure } from "./sdk/errors.ts";
import { readTokenAccount } from "./sdk/token.ts";
import { requirePrivateFile } from "./files.ts";
import { LAST_RESORT_RPC, LAST_RESORT_RPC_MAX_RPS, READ_RPC, READ_RPC_MAX_RPS, RPC, TX_POLL_MS } from "./config.ts";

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
  // the key controls the programs, the Dex and the mint: off localnet it must be private already
  requirePrivateFile(file, "admin keypair", { fix: isLocal });
  return loadKeypair(file);
}

/** The guardian's endpoints, each with its own request spacing, shared by all its connections. */
let endpoints: { main: RpcEndpoint; read: RpcEndpoint | null; last: RpcEndpoint | null } | null = null;
/** A failover of one of the guardian's connections (sdk/rpc.ts rpcFailover), with its own breaker. `main` first:
 *  SOLANA_RPC_URL, READ_RPC_URL, LAST_RESORT_RPC_URL (the loop with its transactions, the indexer). `read` first:
 *  READ_RPC_URL, SOLANA_RPC_URL, LAST_RESORT_RPC_URL (the API reads). Levels: primary, secondary, public. */
export function guardianFailover(first: "main" | "read", label: string): RpcFailover {
  endpoints ??= {
    main: rpcEndpoint(RPC, Number(process.env.RPC_MAX_RPS ?? 0)),
    read: READ_RPC ? rpcEndpoint(READ_RPC, READ_RPC_MAX_RPS) : null,
    last: LAST_RESORT_RPC ? rpcEndpoint(LAST_RESORT_RPC, LAST_RESORT_RPC_MAX_RPS) : null,
  };
  const order = (first === "main" ? [endpoints.main, endpoints.read] : [endpoints.read, endpoints.main]).filter((e) => e !== null);
  return rpcFailover([...order.map((endpoint, i) => ({ name: i === 0 ? "primary" : "secondary", endpoint })), { name: "public", endpoint: endpoints.last }],
    { log: (m) => console.log(`[rpc] ${label}: ${m}`) });
}

export class Chain {
  conn: Connection;
  /** every confirmed transaction, in order — the evidence trail of a run */
  log: { label: string; sig: string }[] = [];
  /** A long-running service turns this off so that `log` does not grow without bound. */
  keepLog = true;
  /** The fetch of `conn`: requests made through it share its spacing (`maxRps`). */
  readonly fetch: typeof fetch;
  private signer: WalletSigner;
  /** `maxRps` > 0 spaces out all HTTP RPC requests (public devnet endpoints rate-limit aggressively). Network errors
   *  and HTTP 502/503/504 are retried with backoff (sdk/rpc.ts); RPC_DEBUG=1 logs every non-200 answer. */
  /** `failover`: requests go through it (sdk/rpc.ts) instead of to `rpc` alone, and `maxRps` does not apply: its
   *  endpoints have their own spacing. One transaction stays on one endpoint (sendAndConfirm). */
  constructor(rpc: string, public payer: Keypair, maxRps = Number(process.env.RPC_MAX_RPS ?? 0), readonly failover?: RpcFailover) {
    const logged: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      if (res.status !== 200 && process.env.RPC_DEBUG) {
        let method = "?"; try { method = JSON.parse(String(init?.body)).method; } catch { /* batch or non-JSON */ }
        console.error(`[rpc] ${method} → HTTP ${res.status} ${[...res.headers.entries()].filter(([k]) => /ratelimit|retry/.test(k)).map(([k, v]) => `${k}=${v}`).join(" ")}`);
      }
      return res;
    };
    this.fetch = failover?.fetch ?? rpcFetch({ maxRps, fetchImpl: logged });
    this.conn = failover ? failoverConnection(rpc, failover) : new Connection(rpc, { commitment: "confirmed", fetch: this.fetch });
    this.signer = keypairSigner(payer);
  }

  /** Send with the admin key as fee payer and confirm by polling (sdk/transactions.ts). A transaction is sent again,
   *  newly signed, only when the first one can no longer execute (blockhash expired) or was never sent. */
  async send(label: string, ixs: TransactionInstruction[], signers: Keypair[] = [], cu = 600_000, opts: { onSignature?: (signature: string) => void } = {}): Promise<string> {
    const others = signers.filter((s) => !s.publicKey.equals(this.payer.publicKey));
    for (let attempt = 0; ; attempt++) {
      try {
        const { signature } = await sendAndConfirm(this.conn, this.signer, ixs, { signers: others, computeUnits: cu, onSignature: opts.onSignature, pollMs: TX_POLL_MS });
        if (this.keepLog) this.log.push({ label, sig: signature });
        return signature;
      } catch (e) {
        const resend = e instanceof TxFailure && (e.kind === "expired" || (e.kind === "rpc" && !e.signature));
        if (resend && attempt < 8) { await sleep(1_000); continue; }
        if (e instanceof Error) e.message = `${label}: ${e.message}`;
        throw e;
      }
    }
  }
  /** Simulate only (signatures are not checked). Null when the transaction would succeed, else the custom error
   *  code, or -1 for a failure without one. */
  async simulate(ixs: TransactionInstruction[]): Promise<number | null> {
    const s = await simulate(this.conn, this.payer.publicKey, ixs);
    return s.failure ? s.failure.code ?? -1 : null;
  }
  /** Wait until `sig` is confirmed, polling getSignatureStatuses (no websocket). */
  async confirm(sig: string, timeoutMs = 60_000): Promise<void> {
    for (const t0 = Date.now(); ; await sleep(TX_POLL_MS ?? 400)) {
      const st = (await this.conn.getSignatureStatuses([sig])).value[0];
      if (st?.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(st.err)}`);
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
  async waitSlots(n: number) { const s = await this.conn.getSlot("confirmed"); while ((await this.conn.getSlot("confirmed")) < s + n) await sleep(Math.min(200, TX_POLL_MS ?? 200)); }
  async waitUntilSlot(target: bigint) { while ((await this.slot()) < target) await sleep(Math.min(200, TX_POLL_MS ?? 200)); }
  async tokenBalance(k: PublicKey): Promise<bigint> {
    const t = readTokenAccount(await this.conn.getAccountInfo(k, "confirmed"));
    if (!t) throw new Error(`${k.toBase58()} is not a token account`);
    return t.amount;
  }
  async newAccount(owner: PublicKey, size: number, label = "createAccount"): Promise<PublicKey> {
    const kp = Keypair.generate();
    await this.send(label, [SystemProgram.createAccount({ fromPubkey: this.payer.publicKey, newAccountPubkey: kp.publicKey, lamports: await this.conn.getMinimumBalanceForRentExemption(size), space: size, programId: owner })], [kp]);
    return kp.publicKey;
  }
  /** Accounts of `program` that match `filters`. */
  async programAccounts(program: PublicKey, filters: GetProgramAccountsFilter[]): Promise<{ pubkey: PublicKey; data: Buffer }[]> {
    const r = await this.conn.getProgramAccounts(program, { commitment: "confirmed", filters });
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
