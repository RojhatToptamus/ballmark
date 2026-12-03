// sendAndConfirm against a fake RPC node: which failure kind the UI sees when the node refuses, when the transaction
// itself would fail, and when the node cannot be reached.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, SendTransactionError, TransactionInstruction } from "@solana/web3.js";
import { keypairSigner, sendAndConfirm } from "../../src/sdk/transactions.ts";
import { describeFailure, TxFailure } from "../../src/sdk/errors.ts";

// an instruction of a program that stands for the core (error 107 = insufficientMargin there)
const payer = Keypair.generate(), ixs = [new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }], data: Buffer.from([7]) })];

/** The first simulation (before signing) succeeds; the second one, after a refused send, answers `resimulated`. */
function node(o: { send: () => Promise<string>; resimulated?: unknown; blockhash?: () => Promise<unknown> }): Connection {
  let simulations = 0;
  return {
    simulateTransaction: async () => ({ context: { slot: 1 }, value: { err: simulations++ === 0 ? null : o.resimulated ?? null, logs: [], unitsConsumed: 1_000, accounts: null } }),
    getLatestBlockhash: o.blockhash ?? (async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000 })),
    sendRawTransaction: o.send,
  } as unknown as Connection;
}
const failure = async (conn: Connection) => {
  try { await sendAndConfirm(conn, keypairSigner(payer), ixs); } catch (e) { if (e instanceof TxFailure) return e; throw e; }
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

test("an expired blockhash at send time is reported as expired", async () => {
  const f = await failure(node({ send: refusal("Transaction simulation failed: Blockhash not found"), resimulated: "BlockhashNotFound" }));
  assert.equal(f.kind, "expired");
});

test("a node that cannot be reached is an rpc failure without a node message", async () => {
  const f = await failure(node({ send: async () => "", blockhash: async () => { throw new TypeError("fetch failed"); } }));
  assert.equal(f.kind, "rpc");
  assert.equal(f.nodeMessage, undefined);
  assert.equal(describeFailure(f), "The network could not be reached. Nothing was sent.");
});
