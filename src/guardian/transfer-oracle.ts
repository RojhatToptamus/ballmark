// Transfer claims: the guardian's record of official transfer fees on their way to the market, and its relay.
//
// Who decides: UMA's Optimistic Oracle V3, through the TransferFeeOracle contract (evm/src/TransferFeeOracle.sol).
// Nothing in this file can make a fee true or change one. Everything it sends, anybody else can send as well.
//
//   PROPOSED      A proposal with its official document, kept here only. It changes nothing anywhere.
//   UNDER_REVIEW  An assertion on UMA in its challenge period, or disputed and waiting for UMA's vote. The market
//                 trades and prices itself as usual. Assertions that others made directly on UMA appear here too.
//   REJECTED      UMA resolved the assertion as not true, or the operator dropped a proposal before submitting it.
//   APPROVED      UMA settled the assertion as true. The fee is published to Wormhole and brought to Solana.
//   CARRYING      The market's feed holds the fee and the on-chain oracle walks the mark to it (guardian.ts).
//   DONE          The mark reached the fee. Internal pricing has resumed.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { PublicKey } from "@solana/web3.js";
import { CLUSTER, DOCUMENTS_ALLOW_PRIVATE_HOSTS, E6, GUARDIAN, PROPOSALS } from "../config.ts";
import type { AssertedEvent, EvmOracle, FeeMeter } from "../oracle/evm.ts";
import type { VaaSource } from "../oracle/wormhole.ts";
import * as L from "../percolator/index.ts";
import { downloadDocument } from "./download.ts";
import type { ClaimStatus, ProposalInput, TransferClaimView } from "../sdk/api-types.ts";
import { RequestError } from "./request-error.ts";
import { writeFileAtomic } from "../files.ts";

export type { ClaimStatus, ProposalInput };
export interface StoredDocument { url: string | null; file: string; sha256: string; bytes: number; contentType: string; fetchedAt: string }
export interface TransferClaim {
  id: string; player: string;
  /** fixed, guaranteed fee in whole US dollars, excluding VAT and contingent bonuses. Equals the mark in E6 units. */
  feeUsd: string;
  source: string;                 // e.g. "KAP", "CMVM", "Borsa Italiana"
  proposer: string; proposedAt: string;
  document: StoredDocument;
  status: ClaimStatus;
  history: { at: string; status: ClaimStatus; by: string; note?: string }[];
  execution?: { fromMark?: string; startedSlot?: string; finishedSlot?: string; steps?: number };
  /** The assertion on UMA, from the moment it exists. */
  uma?: UmaAssertion;
  /** Submitted by the guardian on its own (self-service on a demo market, demo-transfers.ts): recorded before the
   *  assertion is sent, so that a restart in between still counts it. */
  selfService?: { requestedAt: string };
  /** Fees of the EVM transactions the guardian sent for this claim, in wei, from their receipts. */
  evmFees?: { at: string; wei: string }[];
}
export interface UmaAssertion {
  assertionId: string; asserter: string; assertedAt: number; challengeEndsAt: number; txHash: string; block: number;
  disputed: boolean;
  /** Sequence number of the Wormhole message with the verified fee, once it is published. */
  wormholeSequence: string | null;
  /** The message was verified on Solana and handed to the market's feed. */
  delivered: boolean;
}

export interface TransferOracle {
  /** Resolves when no relay round and no submission to UMA is running (for a graceful stop). */
  idle?(): Promise<void>;
  /** Wei held by the relay's EVM account; null without an EVM connection. */
  relayBalance?(): Promise<bigint | null>;
  propose(input: ProposalInput): Promise<TransferClaim>;
  get(id: string): TransferClaim | undefined;
  list(): TransferClaim[];
  /** The claim of a UMA assertion (0x and 64 hex digits). */
  byAssertion(assertionId: string): TransferClaim | undefined;
  /** REVIEW: the operator submits a proposal to UMA as an assertion and posts the bond (PROPOSED → UNDER_REVIEW).
   *  REJECT: the operator drops a proposal that was not submitted. APPROVE does not exist: UMA decides. */
  decide(id: string, decision: "REVIEW" | "APPROVE" | "REJECT", by: string, note?: string, opts?: { selfService?: boolean }): Promise<TransferClaim>;
  /** The claim to show as the market's current one: a fixing in progress, else a verified fee on its way, else an
   *  assertion in its challenge period. */
  active(): TransferClaim | undefined;
  /** Execution progress reported back by the guardian, which reads it from the market's feed. */
  executed(id: string, status: "CARRYING" | "DONE", patch: NonNullable<TransferClaim["execution"]>): TransferClaim;
  /** A delivered fee whose walk this guardian did not carry out: it ended while no guardian ran (DONE), or another
   *  price replaced it in the feed before its walk (REJECTED). */
  concluded(id: string, status: "DONE" | "REJECTED", note: string, finishedSlot: string): TransferClaim;
  /** Count one confirmed step of the executing claim. Kept on disk, so a restart continues the count. */
  carryStepped(id: string): void;
  /** Move every open assertion one step forward: find assertions anybody made, settle on UMA when it allows, publish
   *  a verified fee to Wormhole, bring the signed message to Solana. Does nothing without an EVM connection. */
  advance(): Promise<void>;
  /** Called after every status change, including the proposal, and when an assertion is disputed (`what`). */
  onChange(listener: (claim: TransferClaim, what?: "disputed") => void): void;
}

/** The published form of a claim: the stored file path stays on the server. */
export function claimView(c: TransferClaim): TransferClaimView {
  const { file: _file, ...document } = c.document;
  const e = c.execution, slot = (s?: string) => (s === undefined ? null : Number(s));
  return {
    id: c.id, player: c.player, feeUsd: c.feeUsd, source: c.source, proposer: c.proposer, proposedAt: c.proposedAt,
    document, status: c.status, history: c.history, uma: c.uma ? { ...c.uma } : null,
    execution: e ? { fromMark: e.fromMark ?? null, startedSlot: slot(e.startedSlot), finishedSlot: slot(e.finishedSlot), steps: e.steps ?? null } : null,
    selfService: c.selfService !== undefined,
  };
}

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15_000;
/** A media type ("type/subtype" with optional parameters); anything else is stored as application/octet-stream. */
const mediaType = (v: string | null | undefined) =>
  v && v.length <= 200 && /^[\w.+-]+\/[\w.+-]+(\s*;\s*[\w.-]+=("[^"\r\n]*"|[\w.+-]+))*$/.test(v.trim()) ? v.trim() : "application/octet-stream";

const text = (v: unknown, name: string, max = 100): string => {
  if (typeof v !== "string" || !v.trim()) throw new RequestError(`${name} is required`);
  if (v.trim().length > max) throw new RequestError(`${name} must be at most ${max} characters`);
  return v.trim();
};

/** Why a transfer fee (whole US dollars, equal to the price in E6 units) cannot be carried out, or null. The mark is set to
 *  the fee, so it must be a price the core accepts, and the open-interest cap at that price (oiCapUsd / price) must be
 *  at least one unit, or the market could not reopen in a usable state. */
/** The lowest fee TransferFeeOracle accepts (MIN_FEE_USD in evm/src/TransferFeeOracle.sol). */
export const MIN_FEE_USD = 10_000n;
export function feeProblem(fee: bigint): string | null {
  if (fee <= 0n) return "feeUsd must be a positive whole number of US dollars";
  if (fee < MIN_FEE_USD) return `feeUsd must be at least USD ${MIN_FEE_USD.toLocaleString("en-US")}`;
  if (fee > L.MAX_PRICE) return `feeUsd is above the highest price the core accepts (USD ${L.MAX_PRICE.toLocaleString("en-US")})`;
  if ((GUARDIAN.oiCapUsd * E6) / fee < E6) return "at this fee the open-interest cap would be below one unit";
  return null;
}

/** The EVM connection of the relay. `deliver` hands a signed Wormhole message to Solana and tells whether the feed
 *  took its fee ("superseded": a newer verified fee was applied before). */
export interface UmaLink {
  evm: EvmOracle; vaas: VaaSource; emitterChain: number; deliver(vaa: Buffer): Promise<"applied" | "superseded">; pollMs: number; fromBlock: number | null;
  /** Blocks the event scan stays behind the head, so that a short reorganization cannot move an assertion it took up
   *  (an assertion id includes its block time). Default 5, about one minute on Sepolia. A local fork mines a block only
   *  per transaction and uses 0. */
  confirmations?: number;
}
const BLOCKS_PER_QUERY = 2_000, QUERIES_PER_POLL = 10;

export class UmaTransferOracle implements TransferOracle {
  private claims: TransferClaim[] = [];
  private file: string; private docs: string; private cursorFile: string;
  private listeners: ((c: TransferClaim, what?: "disputed") => void)[] = [];
  private polledAt = 0; private advancing = false;
  /** Claims whose assertion transaction is being sent (decide REVIEW). */
  private submitting = new Set<string>();
  /** Claims are kept per market, in transfer-claims.<cluster>.<market>.json. Without `link` (no EVM connection)
   *  proposals are stored and nothing is submitted or relayed. */
  constructor(dir: string, private market: PublicKey, private link: UmaLink | null = null) {
    this.file = path.join(dir, `transfer-claims.${CLUSTER}.${market.toBase58()}.json`); this.docs = path.join(dir, "documents", market.toBase58());
    this.cursorFile = path.join(dir, `evm-cursor.${CLUSTER}.${market.toBase58()}.json`);
    fs.mkdirSync(this.docs, { recursive: true });
    if (fs.existsSync(this.file)) this.claims = JSON.parse(fs.readFileSync(this.file, "utf8"));
  }
  onChange(listener: (c: TransferClaim, what?: "disputed") => void) { this.listeners.push(listener); }
  async relayBalance(): Promise<bigint | null> { return this.link ? this.link.evm.provider.getBalance(this.link.evm.wallet.address) : null; }
  async idle() { while (this.advancing || this.submitting.size) await new Promise((r) => setTimeout(r, 50)); }
  private changed(c: TransferClaim, what?: "disputed") { for (const l of this.listeners) l(c, what); }
  private save() { writeFileAtomic(this.file, JSON.stringify(this.claims, null, 1)); }
  private must(id: string) { const c = this.get(id); if (!c) throw new RequestError(`unknown claim ${id}`, 404); return c; }
  private store(id: string, body: Buffer, url: string | null, contentType: string): StoredDocument {
    const file = path.join(this.docs, `${id}.bin`);
    writeFileAtomic(file, body);
    return { url, file, sha256: crypto.createHash("sha256").update(body).digest("hex"), bytes: body.length, contentType, fetchedAt: new Date().toISOString() };
  }

  /** `i` may come straight from a request body, so every field is checked here. */
  async propose(i: ProposalInput): Promise<TransferClaim> {
    for (const k of ["documentUrl", "documentBase64", "documentContentType"] as const)
      if (i[k] !== undefined && typeof i[k] !== "string") throw new RequestError(`${k} must be a string`);
    // The stored address must be the one the document came from: an upload paired with an address (for example a real
    // filing's URL next to a forged PDF) would show that address as the document's source.
    if (i.documentUrl !== undefined && i.documentBase64 !== undefined)
      throw new RequestError("give either documentUrl (the guardian downloads the document) or documentBase64 (an upload), not both");
    const fee = String(i.feeUsd ?? "");
    if (!/^\d+$/.test(fee) || BigInt(fee) === 0n) throw new RequestError("feeUsd must be a positive whole number of US dollars");
    const problem = feeProblem(BigInt(fee));
    if (problem) throw new RequestError(problem);
    if (this.claims.filter((c) => c.status === "PROPOSED").length >= PROPOSALS.maxOpen)
      throw new RequestError(`${PROPOSALS.maxOpen} proposals already wait; try again after an administrator has submitted or dropped some`, 429, { retryAfterSeconds: 600 });
    const player = text(i.player, "player"), source = text(i.source, "source"), proposer = text(i.proposer, "proposer");
    let body: Buffer, contentType = mediaType(i.documentContentType);
    if (i.documentBase64) body = Buffer.from(i.documentBase64, "base64");
    else if (i.documentUrl) {
      // private hosts only on a local validator, where the end-to-end test serves its document from 127.0.0.1
      let d;
      try { d = await downloadDocument(i.documentUrl, { allowPrivate: DOCUMENTS_ALLOW_PRIVATE_HOSTS, maxBytes: MAX_DOCUMENT_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS }); }
      catch (e) {
        // the details (resolved addresses, network errors) stay in the log: they would tell a caller about the network
        console.error(`[guardian] document download for a proposal failed: ${(e as Error).message}`);
        const status = e instanceof RequestError ? e.status : 502;
        if (status === 400 && /must be an https? URL|not a valid URL/.test((e as Error).message)) throw e;
        throw new RequestError(status === 413 ? "the document is larger than 10 MB" : "the document could not be downloaded from documentUrl", status === 400 ? 400 : status);
      }
      body = d.body; contentType = mediaType(d.contentType ?? i.documentContentType);
    }
    else throw new RequestError("an official document is required (documentUrl or documentBase64)");
    if (!body.length) throw new RequestError("the document is empty");
    if (body.length > MAX_DOCUMENT_BYTES) throw new RequestError("the document is larger than 10 MB", 413);
    const id = `${Date.now().toString(36)}-${crypto.createHash("sha256").update(body).digest("hex").slice(0, 8)}`;
    const now = new Date().toISOString();
    const c: TransferClaim = { id, player, feeUsd: BigInt(fee).toString(), source, proposer, proposedAt: now,
      document: this.store(id, body, i.documentUrl ?? null, contentType),
      status: "PROPOSED", history: [{ at: now, status: "PROPOSED", by: proposer }] };
    this.claims.push(c); this.save();
    this.changed(c);
    return c;
  }
  get(id: string) { return this.claims.find((c) => c.id === id); }
  list() { return this.claims; }
  byAssertion(assertionId: string) { const k = assertionId.toLowerCase(); return this.claims.find((c) => c.uma?.assertionId.toLowerCase() === k); }
  active() {
    const first = (s: ClaimStatus) => this.claims.find((c) => c.status === s);
    return first("CARRYING") ?? this.claims.find((c) => c.status === "APPROVED" && !c.uma?.delivered) ?? first("APPROVED") ?? first("UNDER_REVIEW");
  }
  private move(c: TransferClaim, status: ClaimStatus, by: string, note?: string) {
    c.status = status; c.history.push({ at: new Date().toISOString(), status, by, note }); this.save();
    this.changed(c);
    return c;
  }
  private uma(e: AssertedEvent, challengeSeconds: number): UmaAssertion {
    return { assertionId: e.assertionId, asserter: e.asserter, assertedAt: e.assertedAt, challengeEndsAt: e.assertedAt + challengeSeconds, txHash: e.txHash, block: e.block, disputed: false, wormholeSequence: null, delivered: false };
  }
  /** Record the fees a call spent on a claim. */
  private charge(c: TransferClaim, meter: FeeMeter) {
    if (meter.wei <= 0n) return;
    (c.evmFees ??= []).push({ at: new Date().toISOString(), wei: meter.wei.toString() });
    this.save();
  }
  async decide(id: string, decision: "REVIEW" | "APPROVE" | "REJECT", by: string, note?: string, opts: { selfService?: boolean } = {}) {
    const c = this.must(id);
    if (decision === "APPROVE") throw new RequestError("a transfer fee is not approved here: UMA decides. Take the proposal under review to submit it to UMA", 409);
    if (decision === "REJECT") {
      if (c.status !== "PROPOSED") throw new RequestError(`claim is ${c.status}; only a proposal that was not submitted to UMA can be dropped`, 409);
      return this.move(c, "REJECTED", by, note);
    }
    if (c.status !== "PROPOSED") throw new RequestError(`claim is ${c.status}, expected PROPOSED`, 409);
    if (!this.link) throw new RequestError("the guardian has no EVM connection (EVM_RPC_URL, EVM_PRIVATE_KEY, TRANSFER_FEE_ORACLE); assert the fee on the TransferFeeOracle contract directly", 503);
    const problem = feeProblem(BigInt(c.feeUsd));
    if (problem) throw new RequestError(`${problem}; drop this proposal instead`, 409);
    const { evm } = this.link, { liveness } = await evm.info();
    if (opts.selfService) { c.selfService = { requestedAt: new Date().toISOString() }; this.save(); }
    this.submitting.add(c.id);
    let e: AssertedEvent;
    const meter: FeeMeter = { wei: 0n };
    try { e = await evm.assert(this.market, BigInt(c.feeUsd), c.player, evidenceOf(c), meter); }
    finally { this.submitting.delete(c.id); this.charge(c, meter); }
    // The event scan may have taken the assertion up while the transaction confirmed: it then belongs to this claim.
    if (c.uma?.assertionId.toLowerCase() === e.assertionId.toLowerCase()) return c;
    c.uma = this.uma(e, liveness);
    return this.move(c, "UNDER_REVIEW", by, note ?? `asserted on UMA by ${e.asserter}; the challenge period ends ${new Date(c.uma.challengeEndsAt * 1000).toISOString()}`);
  }
  executed(id: string, status: "CARRYING" | "DONE", patch: NonNullable<TransferClaim["execution"]>) {
    const c = this.must(id);
    c.execution = { ...c.execution, ...patch };
    return this.move(c, status, "guardian");
  }
  concluded(id: string, status: "DONE" | "REJECTED", note: string, finishedSlot: string) {
    const c = this.must(id);
    if (status === "DONE") c.execution = { ...c.execution, finishedSlot };
    return this.move(c, status, "guardian", note);
  }
  carryStepped(id: string) {
    const c = this.must(id);
    c.execution = { ...c.execution, steps: (c.execution?.steps ?? 0) + 1 };
    this.save();
  }

  async advance() {
    const l = this.link;
    if (!l || this.advancing || Date.now() - this.polledAt < l.pollMs) return;
    this.advancing = true; this.polledAt = Date.now();
    try {
      await this.discover(l);
      // one claim that keeps failing (an endpoint error, a lost race) must not hold up the others
      const errors: string[] = [];
      for (const c of [...this.claims]) if (c.uma && (c.status === "UNDER_REVIEW" || (c.status === "APPROVED" && !c.uma.delivered)))
        await this.step(l, c).catch((e) => errors.push(`claim ${c.id}: ${(e as Error).message}`));
      if (errors.length) throw new Error(`relay: ${errors.join("; ")}`);
    } finally { this.advancing = false; }
  }
  /** Assertions for this market that somebody made on the contract directly become claims. Their document is the
   *  text of the assertion, which names the evidence. */
  private async discover(l: UmaLink) {
    const head = (await l.evm.provider.getBlockNumber()) - (l.confirmations ?? 5), { liveness } = await l.evm.info();
    let from: number = fs.existsSync(this.cursorFile) ? JSON.parse(fs.readFileSync(this.cursorFile, "utf8")).next : l.fromBlock ?? head;
    // at most about QUERIES_PER_POLL × 10 log requests per poll, also on an endpoint that allows only 10 blocks each
    const span = Math.min(BLOCKS_PER_QUERY, (l.evm.logRange ?? BLOCKS_PER_QUERY) * 10);
    for (let n = 0; n < QUERIES_PER_POLL && from <= head; n++) {
      const to = Math.min(from + span - 1, head);
      for (const e of await l.evm.asserted(this.market, from, to)) {
        if (this.byAssertion(e.assertionId)) continue;
        // The guardian's own assertion for a proposal: the guardian crashed after sending it, or its transaction is
        // still confirming. It belongs to that proposal, so the proposal cannot be submitted (and bonded) twice.
        const own = e.asserter.toLowerCase() === l.evm.wallet.address.toLowerCase()
          ? this.claims.find((c) => !c.uma && (c.status === "PROPOSED" || this.submitting.has(c.id)) && c.feeUsd === e.feeUsd.toString() && evidenceOf(c) === e.evidence)
          : undefined;
        if (own) {
          own.uma = this.uma(e, liveness);
          this.move(own, "UNDER_REVIEW", "guardian", `asserted on UMA by ${e.asserter}; the challenge period ends ${new Date(own.uma.challengeEndsAt * 1000).toISOString()}`);
          continue;
        }
        const id = `uma-${e.assertionId.slice(2, 14)}`, at = new Date(e.assertedAt * 1000).toISOString();
        const text = `Assertion ${e.assertionId} on UMA, made by ${e.asserter} at ${at}.\nPlayer: ${e.player}\nFee: USD ${e.feeUsd}\nEvidence: ${e.evidence}\n`;
        const c: TransferClaim = { id, player: e.player.slice(0, 100), feeUsd: e.feeUsd.toString(), source: "UMA assertion", proposer: e.asserter, proposedAt: at,
          document: this.store(id, Buffer.from(text), /^https:\/\/\S+$/.test(e.evidence) ? e.evidence : null, "text/plain; charset=utf-8"),
          status: "UNDER_REVIEW", history: [{ at, status: "UNDER_REVIEW", by: e.asserter, note: "asserted on UMA directly" }], uma: this.uma(e, liveness) };
        this.claims.push(c); this.save();
        this.changed(c);
      }
      from = to + 1;
      writeFileAtomic(this.cursorFile, JSON.stringify({ next: from }));
    }
  }
  private async step(l: UmaLink, c: TransferClaim) {
    const u = c.uma!;
    let a = await l.evm.assertion(u.assertionId);
    if (!a) return;
    if (a.disputed && !u.disputed) {
      u.disputed = true;
      c.history.push({ at: new Date().toISOString(), status: c.status, by: "UMA", note: "disputed on UMA; the fee waits for UMA's vote" }); this.save();
      this.changed(c, "disputed");
    }
    if (!a.resolved) {
      const meter: FeeMeter = { wei: 0n };
      const settled = await l.evm.settle(u.assertionId, meter).finally(() => this.charge(c, meter));
      if (!settled) return; // the challenge period runs, or the vote is not in
      a = (await l.evm.assertion(u.assertionId))!;
    }
    if (!a.truthful) { this.move(c, "REJECTED", "UMA", "UMA resolved the assertion as not true"); return; }
    if (c.status === "UNDER_REVIEW") this.move(c, "APPROVED", "UMA", a.disputed ? "UMA's vote confirmed the assertion" : "the challenge period ended without a dispute");
    if (u.wormholeSequence === null) {
      const meter: FeeMeter = { wei: 0n };
      const seq = a.published ? await l.evm.publishedSequence(u.assertionId, u.block) : await l.evm.publish(u.assertionId, meter).finally(() => this.charge(c, meter));
      if (seq === null) return;
      u.wormholeSequence = seq.toString(); this.save();
    }
    const vaa = await l.vaas.fetch(l.emitterChain, l.evm.emitter, BigInt(u.wormholeSequence));
    if (!vaa) return; // the guardians have not signed yet
    const result = await l.deliver(vaa);
    u.delivered = true; this.save();
    if (result === "superseded" && c.status === "APPROVED") this.move(c, "REJECTED", "guardian", "a newer verified fee reached the market before this one");
  }
}

/** The evidence the disputers see: the document's address, or for an upload its SHA-256 (the guardian serves the file). */
function evidenceOf(c: TransferClaim): string {
  return `${c.document.url ?? `document with SHA-256 ${c.document.sha256}, published by the Ballmark guardian as claim ${c.id}`} (source: ${c.source})`;
}
