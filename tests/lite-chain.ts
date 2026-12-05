// LiteSVM in place of a local validator, for program-level tests: a Chain whose transactions execute in-process.
// The four Ballmark programs (sBPF v3) are loaded from programs/elf; bootstrap() finds them through the programs record.
// Slots do not pass by themselves: every transaction lands one slot later, and waitSlots/waitUntilSlot move the clock.
// Signatures and blockhashes are not checked; the runtime still enforces each instruction's signer and writable flags.
// Only what Client, bootstrap and the SDK read is answered (account reads, rent, slot, simulation).
import fs from "fs";
import path from "path";
import { getTransactionDecoder, address, lamports, type Address } from "@solana/kit";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, type AccountInfo, type TransactionInstruction } from "@solana/web3.js";
import { Chain } from "../src/chain.ts";
import { ELF_DIR, PROGRAMS_FILE } from "../src/config.ts";
import { failureFromError } from "../src/sdk/errors.ts";
import { encodeBase58 } from "../src/sdk/transactions.ts";

// Names of LiteSVM's fieldless error enums, in their declared order (litesvm/dist/internal.d.ts).
const IX_ERRORS = "GenericError InvalidArgument InvalidInstructionData InvalidAccountData AccountDataTooSmall InsufficientFunds IncorrectProgramId MissingRequiredSignature AccountAlreadyInitialized UninitializedAccount UnbalancedInstruction ModifiedProgramId ExternalAccountLamportSpend ExternalAccountDataModified ReadonlyLamportChange ReadonlyDataModified DuplicateAccountIndex ExecutableModified RentEpochModified NotEnoughAccountKeys AccountDataSizeChanged AccountNotExecutable AccountBorrowFailed AccountBorrowOutstanding DuplicateAccountOutOfSync InvalidError ExecutableDataModified ExecutableLamportChange ExecutableAccountNotRentExempt UnsupportedProgramId CallDepth MissingAccount ReentrancyNotAllowed MaxSeedLengthExceeded InvalidSeeds InvalidRealloc ComputationalBudgetExceeded PrivilegeEscalation ProgramEnvironmentSetupFailure ProgramFailedToComplete ProgramFailedToCompile Immutable IncorrectAuthority AccountNotRentExempt InvalidAccountOwner ArithmeticOverflow UnsupportedSysvar IllegalOwner MaxAccountsDataAllocationsExceeded MaxAccountsExceeded MaxInstructionTraceLengthExceeded BuiltinProgramsMustConsumeComputeUnits BorshIoError".split(" ");
const TX_ERRORS = "AccountInUse AccountLoadedTwice AccountNotFound ProgramAccountNotFound InsufficientFundsForFee InvalidAccountForFee AlreadyProcessed BlockhashNotFound CallChainTooDeep MissingSignatureForFee InvalidAccountIndex SignatureFailure InvalidProgramForExecution SanitizeFailure ClusterMaintenance AccountBorrowOutstanding WouldExceedMaxBlockCostLimit UnsupportedVersion InvalidWritableAccount WouldExceedMaxAccountCostLimit WouldExceedAccountDataBlockLimit TooManyAccountLocks AddressLookupTableNotFound InvalidAddressLookupTableOwner InvalidAddressLookupTableData InvalidAddressLookupTableIndex InvalidRentPayingAccount WouldExceedMaxVoteCostLimit WouldExceedAccountDataTotalLimit MaxLoadedAccountsDataSizeExceeded ResanitizationNeeded InvalidLoadedAccountsDataSizeLimit UnbalancedTransaction ProgramCacheHitMaxLimit CommitCancelled".split(" ");

/** A LiteSVM error as the RPC node's JSON form, which the SDK's failureFromError reads. */
function rpcError(e: unknown): unknown {
  if (typeof e === "number") return TX_ERRORS[e] ?? `TransactionError ${e}`;
  const o = e as { index?: number; err?: () => unknown };
  if (typeof o?.index === "number" && typeof o.err === "function") {
    const inner = o.err() as { code?: number } | number;
    if (typeof inner === "number") return { InstructionError: [o.index, IX_ERRORS[inner] ?? `InstructionError ${inner}`] };
    if (typeof inner?.code === "number") return { InstructionError: [o.index, { Custom: inner.code }] };
    return { InstructionError: [o.index, String(inner)] };
  }
  return String(e);
}

const ELFS = { percolator: "percolator.so", limitMatcher: "limit_matcher.so", ewmaOracle: "ewma_oracle.so", fixingFeed: "fixing_feed.so" };
const decoder = getTransactionDecoder();
const addr = (k: PublicKey): Address => address(k.toBase58());

export class LiteChain extends Chain {
  readonly svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false).withTransactionHistory(0n);
  private payerKey: Keypair;

  constructor(payer: Keypair) {
    super("http://127.0.0.1:9", payer); // the Connection is never used: `conn` is replaced below
    this.payerKey = payer;
    const programs: Record<string, string> = {};
    for (const [name, file] of Object.entries(ELFS)) {
      const id = Keypair.generate().publicKey;
      this.svm.addProgramFromFile(addr(id), path.join(ELF_DIR, file));
      programs[name] = id.toBase58();
    }
    fs.mkdirSync(path.dirname(PROGRAMS_FILE), { recursive: true });
    fs.writeFileSync(PROGRAMS_FILE, JSON.stringify({ ...programs, signatures: {} }));
    this.svm.airdrop(addr(payer.publicKey), lamports(1_000_000_000_000n));
    this.conn = this.connection() as never;
  }

  private info(k: PublicKey): AccountInfo<Buffer> | null {
    const a = this.svm.getAccount(addr(k)) as { exists: boolean; data: Uint8Array; executable: boolean; lamports: bigint; programAddress: string };
    return a.exists ? { data: Buffer.from(a.data), executable: a.executable, lamports: Number(a.lamports), owner: new PublicKey(a.programAddress), rentEpoch: 0 } : null;
  }
  private slotNow = () => Number(this.svm.getClock().slot);

  /** The Connection methods that Client, bootstrap and the SDK call. */
  private connection() {
    return {
      rpcEndpoint: "litesvm",
      getAccountInfo: async (k: PublicKey) => this.info(k),
      getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map((k) => this.info(k)),
      getMultipleAccountsInfoAndContext: async (ks: PublicKey[]) => ({ context: { slot: this.slotNow() }, value: ks.map((k) => this.info(k)) }),
      getMinimumBalanceForRentExemption: async (n: number) => Number(this.svm.minimumBalanceForRentExemption(BigInt(n))),
      getBalance: async (k: PublicKey) => Number(this.svm.getBalance(addr(k)) ?? 0n),
      getSlot: async () => this.slotNow(),
      simulateTransaction: async (tx: VersionedTransaction, opts?: { accounts?: { addresses: string[] } }) => {
        const r = this.svm.simulateTransaction(decoder.decode(tx.serialize()) as never);
        if (r instanceof FailedTransactionMetadata) {
          const meta = r.meta();
          return { context: { slot: this.slotNow() }, value: { err: rpcError(r.err()), logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()), accounts: null } };
        }
        const meta = r.meta(), post = new Map(r.postAccounts().map((a) => [String(a.address), a]));
        const accounts = opts?.accounts?.addresses.map((k) => { const a = post.get(k); return a ? { data: [Buffer.from(a.data).toString("base64"), "base64"] } : this.info(new PublicKey(k)) && { data: [this.info(new PublicKey(k))!.data.toString("base64"), "base64"] }; }) ?? null;
        return { context: { slot: this.slotNow() }, value: { err: null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()), accounts } };
      },
    };
  }

  override async send(label: string, ixs: TransactionInstruction[], signers: Keypair[] = [], cu = 600_000): Promise<string> {
    const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs];
    const msg = new TransactionMessage({ payerKey: this.payer.publicKey, recentBlockhash: String(this.svm.latestBlockhash()), instructions }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign([this.payerKey, ...signers.filter((s) => !s.publicKey.equals(this.payer.publicKey))]);
    const r = this.svm.sendTransaction(decoder.decode(tx.serialize()) as never);
    this.svm.warpToSlot(this.svm.getClock().slot + 1n); // as on a validator, the next transaction lands in a later slot
    if (r instanceof FailedTransactionMetadata) {
      const programIds = msg.compiledInstructions.map((ix) => msg.staticAccountKeys[ix.programIdIndex]);
      const f = failureFromError("program", rpcError(r.err()), { programIds, offset: 1, logs: r.meta().logs() });
      f.message = `${label}: ${f.message}`;
      throw f;
    }
    const sig = encodeBase58(tx.signatures[0]);
    if (this.keepLog) this.log.push({ label, sig });
    return sig;
  }
  override async airdrop(to: PublicKey, amount: bigint): Promise<string> { this.svm.airdrop(addr(to), lamports(amount)); return "airdrop"; }
  override async waitSlots(n: number) { this.svm.warpToSlot(this.svm.getClock().slot + BigInt(n)); }
  override async waitUntilSlot(target: bigint) { if (this.svm.getClock().slot < target) this.svm.warpToSlot(target); }
}
