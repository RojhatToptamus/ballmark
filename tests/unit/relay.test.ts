// The relay's bookkeeping (src/guardian/transfer-oracle.ts) against a fake EVM side: one claim per assertion, also when
// the guardian crashed after sending its own assertion or the event scan sees it before the transaction confirms;
// a failing claim does not hold up the others; fees below the contract's minimum are refused at the proposal.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { UmaTransferOracle, type UmaLink } from "../../src/guardian/transfer-oracle.ts";
import type { AssertedEvent } from "../../src/oracle/evm.ts";

const ME = "0x1111111111111111111111111111111111111111";
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** A fake TransferFeeOracle: assertions are events at a block; `resolveAll` ends every challenge period as true. */
class FakeEvm {
  events: (AssertedEvent & { resolved: boolean; published: boolean; seq: bigint | null })[] = [];
  head = 100; n = 0; seq = 0n;
  /** Called inside `assert` after the event exists and before the call returns, as a confirming transaction. */
  beforeReturn: (() => Promise<void>) | null = null;
  wallet = { address: ME }; emitter = Buffer.alloc(32);
  provider = { getBlockNumber: async () => this.head };
  async info() { return { liveness: 7_200 }; }
  async assert(_market: unknown, feeUsd: bigint, player: string, evidence: string): Promise<AssertedEvent> {
    const e = { assertionId: id(++this.n), feeUsd, assertedAt: 1_000 + this.n, asserter: ME, player, evidence, block: ++this.head, txHash: id(1_000 + this.n), resolved: false, published: false, seq: null };
    this.events.push(e);
    if (this.beforeReturn) await this.beforeReturn();
    return e;
  }
  async asserted(_m: unknown, from: number, to: number) { return this.events.filter((e) => e.block >= from && e.block <= to); }
  async assertion(a: string) {
    const e = this.events.find((x) => x.assertionId === a);
    return e ? { disputed: false, resolved: e.resolved, truthful: true, published: e.published } : null;
  }
  async settle() { return false; }
  async publish(a: string) { const e = this.events.find((x) => x.assertionId === a)!; e.published = true; return (e.seq = ++this.seq); }
  async publishedSequence(a: string) { return this.events.find((x) => x.assertionId === a)!.seq; }
  resolveAll() { for (const e of this.events) e.resolved = true; }
}

const setup = (evm: FakeEvm, over: Partial<UmaLink> = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-")), market = Keypair.generate().publicKey;
  const link: UmaLink = { evm: evm as never, vaas: { fetch: async () => Buffer.from("vaa") }, emitterChain: 10002, deliver: async () => "applied", pollMs: 0, fromBlock: 1, confirmations: 0, ...over };
  return { dir, market, oracle: new UmaTransferOracle(dir, market, link), link };
};
const propose = (o: UmaTransferOracle, feeUsd = "10000000") =>
  o.propose({ player: "P", feeUsd, source: "TEST", proposer: "t", documentBase64: Buffer.from(`doc ${feeUsd}`).toString("base64") });

test("a fee below the contract's minimum of USD 10,000 is refused at the proposal", async () => {
  const { oracle } = setup(new FakeEvm());
  await assert.rejects(propose(oracle, "9999"), /at least USD 10,000/);
  await propose(oracle, "10000");
});

test("the event scan that sees the guardian's own assertion before it confirms leaves one claim", async () => {
  const evm = new FakeEvm(), { oracle } = setup(evm);
  const c = await propose(oracle);
  evm.beforeReturn = () => oracle.advance(); // the relay polls while the assertion transaction confirms
  const after = await oracle.decide(c.id, "REVIEW", "admin");
  assert.equal(oracle.list().length, 1);
  assert.equal(after.status, "UNDER_REVIEW");
  assert.equal(after.uma?.assertionId, id(1));
  assert.equal(after.history.filter((h) => h.status === "UNDER_REVIEW").length, 1);
});

test("after a crash between the assertion and its record, a restart gives the assertion to its proposal", async () => {
  const evm = new FakeEvm(), { dir, market, oracle, link } = setup(evm);
  const c = await propose(oracle);
  evm.beforeReturn = async () => { throw new Error("process killed"); }; // the assertion is on chain; nothing was saved
  await assert.rejects(oracle.decide(c.id, "REVIEW", "admin"), /killed/);
  assert.equal(oracle.get(c.id)?.status, "PROPOSED");
  const restarted = new UmaTransferOracle(dir, market, link);
  await restarted.advance();
  assert.equal(restarted.list().length, 1, "no second claim for the same assertion");
  assert.equal(restarted.get(c.id)?.status, "UNDER_REVIEW");
  assert.equal(restarted.get(c.id)?.uma?.assertionId, id(1));
  await assert.rejects(restarted.decide(c.id, "REVIEW", "admin"), /UNDER_REVIEW/, "and it cannot be bonded twice");
});

test("an assertion by somebody else with the same text becomes its own claim", async () => {
  const evm = new FakeEvm(), { oracle } = setup(evm);
  const c = await propose(oracle);
  evm.events.push({ assertionId: id(9), feeUsd: 10_000_000n, assertedAt: 999, asserter: "0x2222222222222222222222222222222222222222", player: "P",
    evidence: `document with SHA-256 x (source: TEST)`, block: ++evm.head, txHash: id(99), resolved: false, published: false, seq: null });
  await oracle.advance();
  assert.equal(oracle.list().length, 2);
  assert.equal(oracle.get(c.id)?.status, "PROPOSED");
});

test("a claim whose delivery keeps failing does not hold up the next one", async () => {
  const evm = new FakeEvm();
  let failFirst = true;
  const { oracle } = setup(evm, { vaas: { fetch: async (_c, _e, seq) => { if (seq === 1n && failFirst) throw new Error("Wormholescan answered HTTP 503"); return Buffer.from("vaa"); } } });
  const a = await propose(oracle, "10000000"), b = await propose(oracle, "12000000");
  await oracle.decide(a.id, "REVIEW", "admin"); await oracle.decide(b.id, "REVIEW", "admin");
  evm.resolveAll();
  await assert.rejects(oracle.advance(), /claim .*503/);
  assert.equal(oracle.get(a.id)?.uma?.delivered, false);
  assert.equal(oracle.get(b.id)?.uma?.delivered, true, "the second claim was delivered in the same round");
  failFirst = false;
  await oracle.advance();
  assert.equal(oracle.get(a.id)?.uma?.delivered, true);
});

test("the event scan stays the configured number of blocks behind the head", async () => {
  const evm = new FakeEvm(), { oracle } = setup(evm, { confirmations: 5 });
  evm.events.push({ assertionId: id(7), feeUsd: 10_000_000n, assertedAt: 1, asserter: "0x2222222222222222222222222222222222222222", player: "P", evidence: "e", block: ++evm.head, txHash: id(77), resolved: false, published: false, seq: null });
  await oracle.advance();
  assert.equal(oracle.list().length, 0, "not yet: the block may still be reorganized");
  evm.head += 5;
  await oracle.advance();
  assert.equal(oracle.list().length, 1);
});
