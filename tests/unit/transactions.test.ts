// sendAndConfirm against a fake RPC node: which failure kind the UI sees when the node refuses, when the transaction
// itself would fail, and when the node cannot be reached; and that a transaction the network already has is never
// reported as failed or expired, so that nobody signs it again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, SendTransactionError, TransactionInstruction, type SignatureStatus } from "@solana/web3.js";
import { keypairSigner, sendAndConfirm } from "../../src/sdk/transactions.ts";
import { describeFailure, TxFailure } from "../../src/sdk/errors.ts";
import { rpcFetch } from "../../src/sdk/rpc.ts";

// an instruction of a program that stands for the core (error 107 = insufficientMargin there)
const payer = Keypair.generate(), ixs = [new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }], data: Buffer.from([7]) })];
const confirmed = (err: unknown = null): SignatureStatus => ({ slot: 110, confirmations: 1, err: err as SignatureStatus["err"], confirmationStatus: "confirmed" });

interface Fake {
  send: () => Promise<string>;
  /** The second simulation, after a refused send. The first one (before signing) succeeds. */
  resimulated?: unknown;
  blockhash?: () => Promise<unknown>;
  /** Status answer number `n` (0-based): the node's slot and the status; default slot 100, unknown. */
  status?: (n: number) => { slot: number; value: SignatureStatus | null };
  /** isBlockhashValid: the node's slot and the answer; default valid. */
  valid?: () => { slot: number; value: boolean };
}
function node(o: Fake): Connection {
  let simulations = 0, statuses = 0;
  return {
    simulateTransaction: async () => ({ context: { slot: 1 }, value: { err: simulations++ === 0 ? null : o.resimulated ?? null, logs: [], unitsConsumed: 1_000, accounts: null } }),
    getLatestBlockhashAndContext: o.blockhash ?? (async () => ({ context: { slot: 100 }, value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 } })),
    sendRawTransaction: o.send,
    getSignatureStatuses: async () => { const s = o.status?.(statuses++) ?? { slot: 100, value: null }; return { context: { slot: s.slot }, value: [s.value] }; },
    isBlockhashValid: async () => { const v = o.valid?.() ?? { slot: 100, value: true }; return { context: { slot: v.slot }, value: v.value }; },
    getTransaction: async () => null,
  } as unknown as Connection;
}
const send = (conn: Connection) => sendAndConfirm(conn, keypairSigner(payer), ixs, { pollMs: 5, timeoutMs: 2_000 });
const failure = async (conn: Connection) => {
  try { await send(conn); } catch (e) { if (e instanceof TxFailure) return e; throw e; }
  throw new Error("expected a failure");
};
const refusal = (message: string) => async (): Promise<string> => {
  throw new SendTransactionError({ action: "simulate", signature: "", transactionMessage: message, logs: [] });
};

test("a node that refuses the transaction is an rpc failure with the node's message, not a simulation failure", async () => {
  const f = await failure(node({ send: refusal("Node is unhealthy") }));
  assert.equal(f.kind, "rpc");
  assert.equal(f.nodeMessage, "Node is unhealthy");
  assert.equal(f.signature, undefined);
  assert.equal(describeFailure(f), "The network did not accept the transaction. Nothing was sent.");
});

test("a preflight failure that the transaction itself causes stays a simulation failure with its code", async () => {
  const f = await failure(node({ send: refusal("Transaction simulation failed: Error processing Instruction 1: custom program error: 0x6b"), resimulated: { InstructionError: [1, { Custom: 107 }] } }));
  assert.equal(f.kind, "simulation");
  assert.equal(f.codeName, "insufficientMargin");
});

test("'blockhash not found' at send time is decided by polling: expired only when a node past the blockhash says so", async () => {
  const f = await failure(node({ send: refusal("Transaction simulation failed: Blockhash not found"), resimulated: "BlockhashNotFound", valid: () => ({ slot: 120, value: false }), status: () => ({ slot: 130, value: null }) }));
  assert.equal(f.kind, "expired");
});

test("a node that cannot be reached is an rpc failure without a node message", async () => {
  const f = await failure(node({ send: async () => "", blockhash: async () => { throw new TypeError("fetch failed"); } }));
  assert.equal(f.kind, "rpc");
  assert.equal(f.nodeMessage, undefined);
  assert.equal(describeFailure(f), "The network could not be reached. Nothing was sent.");
});

test("'already processed' means the network has it: the transaction is confirmed, not failed", async () => {
  const r = await send(node({ send: refusal("Transaction simulation failed: This transaction has already been processed"), resimulated: "AlreadyProcessed", status: (n) => ({ slot: 110, value: n === 0 ? null : confirmed() }) }));
  assert.equal(r.slot, 110);
});

test("a lost answer to a delivered transaction: polling finds it confirmed", async () => {
  const r = await send(node({ send: async () => { throw new TypeError("fetch failed"); }, status: () => ({ slot: 110, value: confirmed() }) }));
  assert.equal(r.slot, 110);
});

test("an error at 'processed' is not final; the confirmed outcome counts", async () => {
  const processedError: SignatureStatus = { slot: 105, confirmations: 0, err: { InstructionError: [1, { Custom: 107 }] }, confirmationStatus: "processed" };
  const r = await send(node({ send: async () => "", status: (n) => ({ slot: 110, value: n === 0 ? processedError : confirmed() }) }));
  assert.equal(r.slot, 110);
});

test("expiry seen by a node ahead while the status comes from a node behind: not expired, and later confirmed", async () => {
  // the blockhash is invalid at slot 200; the status nodes are at slot 150 (behind) until the third answer
  const r = await send(node({ send: async () => "", valid: () => ({ slot: 200, value: false }), status: (n) => (n < 6 ? { slot: 150, value: null } : { slot: 210, value: confirmed() }) }));
  assert.equal(r.slot, 110);
});

test("rpcFetch retries reads on HTTP 502 but never repeats sendTransaction", async () => {
  let calls = 0;
  const f = rpcFetch({ retries: 1, fetchImpl: (async () => { calls++; return new Response("bad gateway", { status: 502 }); }) as typeof fetch });
  const body = (method: string) => ({ method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) });
  assert.equal((await f("http://rpc", body("sendTransaction"))).status, 502);
  assert.equal(calls, 1, "sendTransaction: one attempt");
  calls = 0;
  await f("http://rpc", body("getSlot"));
  assert.equal(calls, 2, "getSlot: retried once");
});
