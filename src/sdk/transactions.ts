// Transaction lifecycle for wallets and keypairs alike: simulate, sign, send, confirm by polling (no websocket),
// rebroadcast until the blockhash expires. Every failure is a TxFailure.
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SendTransactionError, Transaction, TransactionInstruction,
  TransactionMessage, VersionedTransaction, type MessageV0,
} from "@solana/web3.js";
import { failureFromError, TxFailure } from "./errors.ts";
import { onOneEndpoint } from "./rpc.ts";
import { parseCoreEvents, type CoreEvent } from "./events.ts";

/** What the SDK needs from a wallet (the wallet-adapter interface fits). */
export interface WalletSigner {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
}

export function keypairSigner(kp: Keypair): WalletSigner {
  return {
    publicKey: kp.publicKey,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
      if (tx instanceof VersionedTransaction) tx.sign([kp]); else tx.partialSign(kp);
      return tx;
    },
  };
}

export type TxStatus = "simulating" | "signing" | "sending" | "confirming" | "confirmed";

export const MAX_COMPUTE_UNITS = 1_400_000;
/** Largest serialized transaction the network accepts. */
export const MAX_TRANSACTION_BYTES = 1232;
/** Compute-unit limit for a transaction: what the simulation used plus a margin, since state can change before
 *  execution (for example another fill, or ADL). */
export const unitsFor = (consumed: number) => Math.min(MAX_COMPUTE_UNITS, Math.ceil(consumed * 1.2) + 20_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DUMMY_BLOCKHASH = PublicKey.default.toBase58(); // replaced by the RPC node in simulations

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Base58 text of a signature or key. */
export function encodeBase58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) { s = ALPHABET[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; s = "1" + s; }
  return s;
}

function compile(payer: PublicKey, ixs: TransactionInstruction[], blockhash: string, units: number): MessageV0 {
  return new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixs] }).compileToV0Message();
}

/** Serialized size of a transaction with these instructions, including the compute-budget instruction and one
 *  signature per required signer. Compare with MAX_TRANSACTION_BYTES. */
export function transactionSize(payer: PublicKey, ixs: TransactionInstruction[]): number {
  const m = compile(payer, ixs, DUMMY_BLOCKHASH, MAX_COMPUTE_UNITS);
  return 1 + 64 * m.header.numRequiredSignatures + m.serialize().length;
}

const programIdsOf = (m: MessageV0) => m.compiledInstructions.map((ix) => m.staticAccountKeys[ix.programIdIndex]);
/** Number of compute-budget instructions in front of the caller's instructions (a wallet may add its own). */
function budgetOffset(m: MessageV0): number {
  const ids = programIdsOf(m);
  let n = 0;
  while (n < ids.length && ids[n].equals(ComputeBudgetProgram.programId)) n++;
  return n;
}

export interface Simulation {
  ok: boolean;
  slot: number;
  unitsConsumed: number;
  logs: string[];
  /** Core events of the simulated execution (event.instruction counts the compute-budget instruction). */
  events: CoreEvent[];
  /** State after execution of the requested accounts, in request order; null when the account would not exist. */
  accounts: (Buffer | null)[];
  failure: TxFailure | null;
}

/** Simulate `ixs` with `payer` as fee payer. Signatures are not checked, so nothing has to be signed. */
export async function simulate(conn: Connection, payer: PublicKey, ixs: TransactionInstruction[], opts: { accounts?: PublicKey[]; core?: PublicKey } = {}): Promise<Simulation> {
  const m = compile(payer, ixs, DUMMY_BLOCKHASH, MAX_COMPUTE_UNITS);
  let r;
  try {
    r = await conn.simulateTransaction(new VersionedTransaction(m), {
      sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed",
      accounts: opts.accounts?.length ? { encoding: "base64", addresses: opts.accounts.map((k) => k.toBase58()) } : undefined,
    });
  } catch (e) { throw new TxFailure("rpc", `simulation request failed: ${errorText(e)}`); }
  const v = r.value, logs = v.logs ?? [];
  return {
    ok: !v.err, slot: r.context.slot, unitsConsumed: v.unitsConsumed ?? 0, logs, events: parseCoreEvents(logs, opts.core),
    accounts: (v.accounts ?? []).map((a) => (a ? Buffer.from(a.data[0], "base64") : null)),
    failure: v.err ? failureFromError("simulation", v.err, { programIds: programIdsOf(m), offset: 1, logs }) : null,
  };
}

export interface SendOptions {
  /** Further signers, e.g. new-account keypairs. They sign after the wallet, over the message the wallet returns. */
  signers?: Keypair[];
  onStatus?: (s: TxStatus) => void;
  /** Called with the signature once the transaction is signed, before it is sent (e.g. to show an explorer link). */
  onSignature?: (signature: string) => void;
  /** Fixed compute-unit limit. Without it the transaction is simulated first and the limit follows from the result. */
  computeUnits?: number;
  /** Longest status poll interval in ms (default 1,000); the first polls come sooner (300, 500, 800 ms).
   *  Rebroadcast every 2 polls, expiry check every 3 polls. */
  pollMs?: number;
  /** Stop waiting after this many ms without a final status and report "timeout" (default 120,000). */
  timeoutMs?: number;
}

/**
 * Simulate (unless `computeUnits` is given), sign with the wallet, send with preflight, then poll the signature
 * status and rebroadcast the same signed bytes until it is confirmed, fails, or its blockhash expires. The
 * transaction is never re-signed: after "expired" it can no longer execute, after "timeout" its outcome is unknown.
 *
 * A send error does not prove that the network lacks the transaction: an earlier delivery may have succeeded although
 * its answer was lost, and a node of a load-balanced endpoint may be behind. So the status of the signature is read
 * before an error is classified, "already processed" and "blockhash not found" lead to polling, "expired" needs a
 * node at or past the slot at which the blockhash was seen invalid, and an error is final only at "confirmed".
 */
export async function sendAndConfirm(conn: Connection, signer: WalletSigner, ixs: TransactionInstruction[], opts: SendOptions = {}): Promise<{ signature: string; slot: number }> {
  // with a failover connection (rpc.ts), the whole transaction stays on the endpoint it starts on
  conn = onOneEndpoint(conn);
  const status = opts.onStatus ?? (() => {});
  let units = opts.computeUnits;
  if (units === undefined) {
    status("simulating");
    const sim = await simulate(conn, signer.publicKey, ixs);
    if (sim.failure) throw sim.failure;
    units = unitsFor(sim.unitsConsumed);
  }

  status("signing");
  let latest, latestSlot;
  try { ({ value: latest, context: { slot: latestSlot } } = await conn.getLatestBlockhashAndContext("confirmed")); }
  catch (e) { throw new TxFailure("rpc", `could not fetch a recent blockhash: ${errorText(e)}`); }
  let signed: VersionedTransaction;
  try { signed = await signer.signTransaction(new VersionedTransaction(compile(signer.publicKey, ixs, latest.blockhash, units))); }
  catch (e) { throw new TxFailure("rejected", `the wallet did not sign: ${errorText(e)}`); }
  if (opts.signers?.length) signed.sign(opts.signers);
  const first = signed.signatures[0];
  if (!first || first.every((b) => b === 0)) throw new TxFailure("rejected", "the wallet returned the transaction without its signature");
  const signature = encodeBase58(first), raw = signed.serialize(), msg = signed.message as MessageV0;
  opts.onSignature?.(signature);
  const ctx = { programIds: programIdsOf(msg), offset: budgetOffset(msg), signature };
  /** The slot at which a node saw the transaction's blockhash as no longer valid, or null. The node must have reached
   *  the slot at which the blockhash was fetched, so that a node that is behind cannot call a new blockhash unknown. */
  const expiredAt = async (): Promise<number | null> => {
    const r = await conn.isBlockhashValid(msg.recentBlockhash, { commitment: "confirmed", minContextSlot: latestSlot });
    return r.value ? null : r.context.slot;
  };
  /** The signature's status, including history, from a node that has reached `minSlot`; undefined when the request
   *  failed or the node that answered is behind `minSlot`. */
  const statusAt = async (minSlot: number) => {
    try {
      const r = await conn.getSignatureStatuses([signature], { searchTransactionHistory: true });
      return r.context.slot >= minSlot ? r.value[0] : undefined;
    } catch { return undefined; }
  };

  status("sending");
  try { await conn.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 0 }); }
  catch (e) {
    // Without an answer the node may have the transaction; the loop below finds out.
    if (e instanceof SendTransactionError) {
      const nodeMessage = e.transactionError.message;
      const known = await statusAt(0);
      // "already processed": the network has it. "blockhash not found": the node may be behind the blockhash; the
      // loop rebroadcasts the same bytes and decides on expiry with a node that has reached the blockhash's slot.
      if (!known && !/already been processed|AlreadyProcessed|blockhash not found/i.test(nodeMessage)) {
        // The node answered with an error and did not forward the transaction. With preflight on, web3.js reports
        // every such answer as "Simulation failed", also a node that is unhealthy. Simulating again tells a failing
        // transaction apart from a refusing node.
        const again = await conn.simulateTransaction(signed, { sigVerify: false, commitment: "confirmed" }).catch(() => null);
        const err = again?.value.err;
        if (err && err !== "BlockhashNotFound") throw failureFromError("simulation", err, { ...ctx, signature: undefined, logs: again?.value.logs ?? undefined });
        if (!err) throw new TxFailure("rpc", `the RPC node did not accept the transaction: ${nodeMessage}`, { nodeMessage, logs: e.logs });
      }
    }
  }

  status("confirming");
  const poll = opts.pollMs ?? 1_000, deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  const early = [300, 500, 800];
  for (let round = 1; ; round++) {
    await sleep(Math.min(poll, early[round - 1] ?? poll));
    let st;
    try { st = (await conn.getSignatureStatuses([signature])).value[0]; } catch { st = undefined; }
    const final = st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized";
    // an error at "processed" can belong to a fork that is dropped; only a confirmed error is final
    if (st?.err && final) {
      const tx = await conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
      throw failureFromError("program", st.err, { ...ctx, logs: tx?.meta?.logMessages ?? undefined });
    }
    if (st && final) { status("confirmed"); return { signature, slot: st.slot }; }
    const deadAt = st === null && round % 3 === 0 ? await expiredAt().catch(() => null) : null;
    if (deadAt !== null) {
      // one last look, including history, from a node that has reached the slot at which the blockhash was invalid
      await sleep(poll);
      if ((await statusAt(deadAt)) === null) throw new TxFailure("expired", "the blockhash expired before the transaction was confirmed", { signature });
    }
    if (Date.now() > deadline) throw new TxFailure("timeout", `no final status after ${Math.round((opts.timeoutMs ?? 120_000) / 1000)} s`, { signature });
    if (round % 2 === 0 && !st) await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
  }
}
