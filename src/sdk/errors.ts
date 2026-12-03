// Transaction failures in one shape: what kind of failure, the program error if there is one, the logs, and a
// plain-English sentence for the UI (describeFailure).
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { LEAN_ERRORS, LM } from "../percolator/index.ts";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "./token.ts";

/**
 * - rejected: the wallet did not sign. Nothing was sent.
 * - simulation: the transaction would fail (checked before signing or by the RPC node before sending). No fee.
 * - program: the transaction was executed and failed on-chain. The network fee was paid; nothing else changed.
 * - expired: the blockhash expired before the transaction was included. It can never execute; retrying is safe.
 * - rpc: the RPC endpoint could not be reached or refused the request. `signature` is set if it may have been sent.
 * - timeout: sent, but its outcome could not be determined. Check the account before trying again.
 */
export type FailureKind = "rejected" | "simulation" | "program" | "expired" | "rpc" | "timeout";

export interface FailureDetails {
  /** Custom error code of the failing program, and its name. */
  code?: number;
  codeName?: string;
  /** Runtime error that is not a custom code, e.g. "MissingRequiredSignature" or "InsufficientFundsForFee". */
  runtimeError?: string;
  /** Index of the failing instruction among the caller's instructions (compute-budget instructions not counted). */
  instructionIndex?: number;
  programId?: string;
  logs?: string[];
  signature?: string;
  /** The RPC node's own error message, when the node answered with an error instead of accepting the transaction. */
  nodeMessage?: string;
}

export class TxFailure extends Error implements FailureDetails {
  readonly kind: FailureKind;
  code?: number;
  codeName?: string;
  runtimeError?: string;
  instructionIndex?: number;
  programId?: string;
  logs?: string[];
  signature?: string;
  nodeMessage?: string;
  constructor(kind: FailureKind, message: string, details: FailureDetails = {}) {
    super(message);
    this.name = "TxFailure";
    this.kind = kind;
    Object.assign(this, details);
  }
}

// Ballmark uses the core (codes 100..131) and the LimitMatcher (300..306) only. Other percolator-lean programs
// reuse 200..613, so those entries of LEAN_ERRORS do not apply here.
const CORE_NAMES = Object.fromEntries(Object.entries(LEAN_ERRORS).filter(([k]) => Number(k) < 200)) as Record<number, string>;
const TOKEN_NAMES: Record<number, string> = {
  0: "notRentExempt", 1: "insufficientFunds", 2: "invalidMint", 3: "mintMismatch", 4: "ownerMismatch", 5: "fixedSupply",
  6: "alreadyInUse", 7: "invalidNumberOfProvidedSigners", 8: "invalidNumberOfRequiredSigners", 9: "uninitializedState",
  10: "nativeNotSupported", 11: "nonNativeHasBalance", 12: "invalidInstruction", 13: "invalidState", 14: "overflow",
  15: "authorityTypeNotSupported", 16: "mintCannotFreeze", 17: "accountFrozen", 18: "mintDecimalsMismatch",
};
const SYSTEM_NAMES: Record<number, string> = {
  0: "accountAlreadyInUse", 1: "resultWithNegativeLamports", 2: "invalidProgramId", 3: "invalidAccountDataLength",
  4: "maxSeedLengthExceeded", 5: "addressWithSeedMismatch",
};

/** Name of a custom error code raised by an instruction of `programId`. Core instructions that call the token
 *  program (deposit, withdraw, liquidate) pass its codes (below 100) through, and TradeWithMatcher passes the
 *  LimitMatcher's codes (300..306) through. */
export function errorCodeName(programId: PublicKey | string | undefined, code: number): string {
  const p = programId?.toString();
  if (p === SystemProgram.programId.toBase58()) return `system.${SYSTEM_NAMES[code] ?? code}`;
  if (p === TOKEN_PROGRAM_ID.toBase58()) return `token.${TOKEN_NAMES[code] ?? code}`;
  if (p === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()) return `associatedToken.${code}`;
  if (code < 100) return `token.${TOKEN_NAMES[code] ?? code}`;
  if (LM.ERRORS[code]) return `limitMatcher.${LM.ERRORS[code]}`;
  return CORE_NAMES[code] ?? `custom.${code}`;
}

/** A failure from a TransactionError value (simulation result or signature status). `programIds` lists the program
 *  of every instruction in the transaction; `offset` is the number of instructions placed before the caller's
 *  instructions (compute budget). */
export function failureFromError(kind: "simulation" | "program", err: unknown, ctx: { programIds: PublicKey[]; offset: number; logs?: string[]; signature?: string }): TxFailure {
  const details: FailureDetails = { logs: ctx.logs, signature: ctx.signature };
  const ie = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError;
  if (ie) {
    const [index, inner] = ie;
    const program = ctx.programIds[index];
    details.instructionIndex = index - ctx.offset;
    details.programId = program?.toBase58();
    const custom = (inner as { Custom?: number } | null)?.Custom;
    if (typeof custom === "number") { details.code = custom; details.codeName = errorCodeName(program, custom); }
    else details.runtimeError = typeof inner === "string" ? inner : JSON.stringify(inner);
  } else details.runtimeError = typeof err === "string" ? err : Object.keys(err ?? {})[0] ?? JSON.stringify(err);
  const what = details.code !== undefined ? `${details.code} ${details.codeName}` : details.runtimeError;
  const where = details.instructionIndex !== undefined ? `instruction ${details.instructionIndex}: ` : "";
  return new TxFailure(kind, `${kind === "simulation" ? "simulation failed" : "transaction failed"}: ${where}${what}`, details);
}

const CORE_MESSAGES: Record<string, string> = {
  invalidStatus: "The market is not active: it is winding down, resolved or closed.",
  unauthorized: "Only the market's authority can do this.",
  invalidParams: "The request is not valid for the current state, for example a zero amount or more than the open position.",
  oracleStale: "The market is paused because the price oracle has not updated for too long. New positions and liquidations are rejected until it resumes.",
  insufficientMargin: "Not enough free collateral: your equity after this action would be below the initial margin, which is 100% of the position value at 1x.",
  insufficientFunds: "Not enough capital in your trading account for this amount, including fees and the difference between the trade price and the mark.",
  ownerMismatch: "This account belongs to a different wallet.",
  dexMismatch: "This account belongs to a different exchange deployment.",
  oiLimitExceeded: "New positions are not accepted now: the market has not opened yet, a transfer fixing is in progress, or the open-interest cap is reached.",
  adlHaircutActive: "The market is in deficit mode. New positions are rejected until the reset is finished.",
  positionHealthy: "The position is above its margin requirement and cannot be liquidated.",
  exitWindowActive: "The wind-down exit window is still open.",
  nonzeroOi: "The market still has open positions.",
  invalidSide: "The trade does not match the side of the open position.",
  stalePortfolioLeg: "A position was not refreshed in the same transaction. Try again.",
  portfolioFull: "The trading account already holds positions in 8 markets.",
  legNotFound: "There is no open position to reduce in this market.",
  oracleSameSlot: "The oracle already updated in this slot.",
  execPriceClamp: "The price is outside the allowed band of 3% around the mark, or worse than your limit price.",
  invalidMatcher: "The maker's order book cannot be used for this trade.",
  "limitMatcher.paused": "The maker's order book is paused.",
  "limitMatcher.noMatchingOrder": "The resting order is no longer available at that price: it was filled or cancelled, or the mark moved.",
  "limitMatcher.badSlot": "That order slot does not exist. Slots are numbered 0 to 7.",
  "limitMatcher.badOrderType": "This order type is not supported.",
  "limitMatcher.badMarket": "The order book belongs to a different exchange or market.",
  "token.insufficientFunds": "Not enough test USDC in your wallet.",
  "system.resultWithNegativeLamports": "Not enough SOL in your wallet to pay for the new accounts.",
  "system.accountAlreadyInUse": "The account already exists.",
};
const RUNTIME_MESSAGES: Record<string, string> = {
  InsufficientFundsForFee: "Your wallet has no SOL for the network fee.",
  AccountNotFound: "Your wallet has no SOL for the network fee.",
  InsufficientFundsForRent: "Not enough SOL to keep the new account open (rent).",
  MissingRequiredSignature: "A required signature is missing.",
  ComputationalBudgetExceeded: "The transaction ran out of compute units.",
  ProgramFailedToComplete: "The transaction ran out of compute units.",
  AccountAlreadyInitialized: "The account already exists.",
  BlockhashNotFound: "The transaction expired before it reached the network.",
};

/** One plain-English sentence for the UI. */
export function describeFailure(f: TxFailure): string {
  switch (f.kind) {
    case "rejected": return "The wallet did not sign the transaction. Nothing was sent.";
    case "expired": return "The transaction expired before it was confirmed. Nothing was executed, so you can try again.";
    case "timeout": return "The transaction was sent, but its outcome is not known yet. Check your account before you try again.";
    case "rpc": return f.signature
      ? "The network connection failed after the transaction was sent. Check your account before you try again."
      : f.nodeMessage !== undefined ? "The network did not accept the transaction. Nothing was sent." : "The network could not be reached. Nothing was sent.";
  }
  const known = (f.codeName && CORE_MESSAGES[f.codeName]) ?? (f.runtimeError && RUNTIME_MESSAGES[f.runtimeError]);
  const reason = known ?? `The program rejected it (${f.codeName ?? f.runtimeError ?? "unknown error"}).`;
  return f.kind === "program" ? `The transaction failed on-chain and only the network fee was charged. ${reason}` : reason;
}
