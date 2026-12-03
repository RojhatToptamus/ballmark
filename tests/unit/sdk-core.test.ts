// Pure SDK parts: event parsing, core arithmetic, base58, error mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { parseCoreEvents } from "../../src/sdk/events.ts";
import { liquidationMarks, marginFor, mulDivCeil, priceBand, spreadAmount, tradeFee } from "../../src/sdk/math.ts";
import { encodeBase58, transactionSize, MAX_TRANSACTION_BYTES } from "../../src/sdk/transactions.ts";
import { describeFailure, errorCodeName, failureFromError, TxFailure } from "../../src/sdk/errors.ts";
import { TOKEN_PROGRAM_ID } from "../../src/sdk/token.ts";

const CORE = Keypair.generate().publicKey, LMP = Keypair.generate().publicKey;

test("core events are read only while the core program executes, with their top-level instruction", () => {
  const logs = [
    `Program ${ComputeBudgetProgram.programId.toBase58()} invoke [1]`, `Program ${ComputeBudgetProgram.programId.toBase58()} success`,
    `Program ${CORE.toBase58()} invoke [1]`, "Program log: 0x4, 0x7, 0x77359400, 0x77359400, 0x0", `Program ${CORE.toBase58()} success`,
    `Program ${CORE.toBase58()} invoke [1]`,
    `Program ${LMP.toBase58()} invoke [2]`, "Program log: 0x2, 0x105, 0x1, 0x1, 0x1", `Program ${LMP.toBase58()} success`,
    "Program log: 0x2, 0x104, 0x2625a00, 0x4dd1e0, 0x4c4b40", "Program log: Instruction: TransferChecked",
    `Program ${CORE.toBase58()} consumed 9000 of 200000 compute units`, `Program ${CORE.toBase58()} success`,
  ];
  const events = parseCoreEvents(logs, CORE);
  assert.deepEqual(events, [
    { instruction: 1, type: "deposit", portfolioId: 7n, amount: 2_000_000_000n, capitalAfter: 2_000_000_000n },
    { instruction: 2, type: "trade", marketId: 1n, mode: 4, qty: 40_000_000n, execPrice: 5_100_000n, markPrice: 5_000_000n },
  ]);
  assert.equal(parseCoreEvents(logs).length, 3, "without a program filter any sol_log_64 line counts");
});

test("core arithmetic rounds as the program does", () => {
  assert.equal(mulDivCeil(7n, 3n, 2n), 11n);
  assert.deepEqual(priceBand(5_000_000n, 300n), { low: 4_850_000n, high: 5_150_000n });
  assert.equal(tradeFee(40_000_000n, 5_000_000n, 20n), 400_000n);
  assert.equal(tradeFee(1n, 5_000_000n, 20n), 1n, "a fee on a tiny quantity rounds up to 1");
  assert.equal(spreadAmount(40_000_000n, 5_150_000n, 5_000_000n), 6_000_000n);
  assert.equal(marginFor(300_000_000n, 5_000_000n, 10_000n, 1_000_000n), 1_500_000_000n);
  assert.equal(marginFor(1n, 5_000_000n, 2_000n, 1_000_000n), 1_000_000n, "the minimum margin applies");
  assert.equal(marginFor(0n, 5_000_000n, 2_000n, 1_000_000n), 0n);
});

test("derived liquidation marks: a 1x long never, a 1x short at the documented multiples", () => {
  assert.deepEqual(liquidationMarks("long", 100_000_000n, 500_000_000n, 5_000_000n, 2_000n), { takeover: null, adl: null, bankrupt: null });
  const s = liquidationMarks("short", 100_000_000n, 500_000_000n, 5_000_000n, 2_000n); // equity = notional
  assert.equal(s.takeover, 8_333_333n); // 1.667 × entry
  assert.equal(s.adl, 9_090_909n);      // 1.818 × entry
  assert.equal(s.bankrupt, 10_000_000n); // 2 × entry
});

test("base58 matches web3.js for keys and handles leading zero bytes", () => {
  for (let i = 0; i < 20; i++) { const k = Keypair.generate().publicKey; assert.equal(encodeBase58(k.toBytes()), k.toBase58()); }
  assert.equal(encodeBase58(new Uint8Array(32)), PublicKey.default.toBase58());
  assert.equal(encodeBase58(new Uint8Array([0, 0, 1])), "112");
});

test("transaction size counts the compute-budget instruction and the signatures", () => {
  const payer = Keypair.generate().publicKey, to = Keypair.generate().publicKey;
  const n = transactionSize(payer, [SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: 1 })]);
  assert.ok(n > 64 + 3 * 32 && n < MAX_TRANSACTION_BYTES, `size ${n}`);
});

test("error codes are named per program", () => {
  assert.equal(errorCodeName(CORE, 107), "insufficientMargin");
  assert.equal(errorCodeName(CORE, 301), "limitMatcher.noMatchingOrder", "TradeWithMatcher passes the matcher's code through");
  assert.equal(errorCodeName(CORE, 1), "token.insufficientFunds", "deposit passes the token program's code through");
  assert.equal(errorCodeName(TOKEN_PROGRAM_ID, 1), "token.insufficientFunds");
  assert.equal(errorCodeName(SystemProgram.programId, 1), "system.resultWithNegativeLamports");
});

test("failures carry the caller's instruction index, the program and a plain sentence", () => {
  const f = failureFromError("simulation", { InstructionError: [2, { Custom: 114 }] }, { programIds: [ComputeBudgetProgram.programId, CORE, CORE], offset: 1 });
  assert.equal(f.instructionIndex, 1);
  assert.equal(f.programId, CORE.toBase58());
  assert.equal(f.codeName, "oiLimitExceeded");
  assert.match(describeFailure(f), /New positions are not accepted now/);
  const fee = failureFromError("simulation", "AccountNotFound", { programIds: [], offset: 1 });
  assert.equal(fee.runtimeError, "AccountNotFound");
  assert.match(describeFailure(fee), /no SOL/);
  assert.match(describeFailure(new TxFailure("program", "x", { code: 107, codeName: "insufficientMargin" })), /only the network fee was charged/);
  assert.match(describeFailure(new TxFailure("timeout", "x", { signature: "s" })), /outcome is not known/);
});
