// Transfer oracle: turns "club X officially sold player Y for F euros" into a value the guardian may act on.
// The guardian only depends on the `TransferOracle` interface, so the admin-approval implementation below can be
// replaced by an optimistic oracle (bonded proposal, challenge window, external arbitration) without touching it.
//
// AdminApprovalOracle rules:
//  - anyone may propose; a proposal alone changes nothing;
//  - only an explicit admin decision finalizes a claim. Silence or elapsed time never does;
//  - the official document is downloaded at proposal time and kept with its SHA-256, URL, source and timestamps.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { PublicKey } from "@solana/web3.js";
import { CLUSTER, DOCUMENTS_ALLOW_PRIVATE_HOSTS } from "../config.ts";
import { downloadDocument } from "./download.ts";
import type { ClaimStatus, ProposalInput, TransferClaimView } from "../sdk/api-types.ts";
import { RequestError } from "./request-error.ts";

export type { ClaimStatus, ProposalInput };
export interface StoredDocument { url: string | null; file: string; sha256: string; bytes: number; contentType: string; fetchedAt: string }
export interface TransferClaim {
  id: string; player: string;
  /** fixed, guaranteed fee in whole euros, excluding VAT and contingent bonuses. Equals the mark in E6 units. */
  feeEur: string;
  source: string;                 // e.g. "KAP", "CMVM", "Borsa Italiana"
  proposer: string; proposedAt: string;
  document: StoredDocument;
  status: ClaimStatus;
  history: { at: string; status: ClaimStatus; by: string; note?: string }[];
  execution?: { fromMark?: string; startedSlot?: string; finishedSlot?: string; steps?: number };
}

export interface TransferOracle {
  propose(input: ProposalInput): Promise<TransferClaim>;
  get(id: string): TransferClaim | undefined;
  list(): TransferClaim[];
  /** Human or protocol decision. PROPOSED → UNDER_REVIEW → APPROVED, or → REJECTED from either. */
  decide(id: string, decision: "REVIEW" | "APPROVE" | "REJECT", by: string, note?: string): TransferClaim;
  /** The single claim the guardian must act on (UNDER_REVIEW, APPROVED or CARRYING), if any. */
  active(): TransferClaim | undefined;
  /** Execution progress reported back by the guardian. */
  executed(id: string, status: "CARRYING" | "DONE", patch: NonNullable<TransferClaim["execution"]>): TransferClaim;
  /** Count one confirmed carry step of the executing claim. Kept on disk, so a restart continues the count. */
  carryStepped(id: string): void;
  /** Called after every status change, including the proposal. */
  onChange(listener: (claim: TransferClaim) => void): void;
}

/** The published form of a claim: the stored file path stays on the server. */
export function claimView(c: TransferClaim): TransferClaimView {
  const { file: _file, ...document } = c.document;
  const e = c.execution, slot = (s?: string) => (s === undefined ? null : Number(s));
  return {
    id: c.id, player: c.player, feeEur: c.feeEur, source: c.source, proposer: c.proposer, proposedAt: c.proposedAt,
    document, status: c.status, history: c.history,
    execution: e ? { fromMark: e.fromMark ?? null, startedSlot: slot(e.startedSlot), finishedSlot: slot(e.finishedSlot), steps: e.steps ?? null } : null,
  };
}

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15_000;
/** A media type ("type/subtype" with optional parameters); anything else is stored as application/octet-stream. */
const mediaType = (v: string | null | undefined) =>
  v && v.length <= 200 && /^[\w.+-]+\/[\w.+-]+(\s*;\s*[\w.-]+=("[^"\r\n]*"|[\w.+-]+))*$/.test(v.trim()) ? v.trim() : "application/octet-stream";

const text = (v: unknown, name: string): string => {
  if (typeof v !== "string" || !v.trim()) throw new RequestError(`${name} is required`);
  return v.trim();
};

export class AdminApprovalOracle implements TransferOracle {
  private claims: TransferClaim[] = [];
  private file: string; private docs: string;
  private listeners: ((c: TransferClaim) => void)[] = [];
  /** Claims are kept per market. A claims file of the older per-cluster format belongs to the market that is
   *  current when this version first starts, and is renamed to that market's file. */
  constructor(dir: string, market: PublicKey) {
    this.file = path.join(dir, `transfer-claims.${CLUSTER}.${market.toBase58()}.json`); this.docs = path.join(dir, "documents", market.toBase58());
    fs.mkdirSync(this.docs, { recursive: true });
    const legacy = path.join(dir, `transfer-claims.${CLUSTER}.json`);
    if (!fs.existsSync(this.file) && fs.existsSync(legacy)) {
      fs.renameSync(legacy, this.file);
      console.log(`[guardian] adopted ${legacy} (older per-cluster format) as the transfer claims of market ${market.toBase58()}`);
    }
    if (fs.existsSync(this.file)) this.claims = JSON.parse(fs.readFileSync(this.file, "utf8"));
  }
  onChange(listener: (c: TransferClaim) => void) { this.listeners.push(listener); }
  private changed(c: TransferClaim) { for (const l of this.listeners) l(c); }
  private save() { fs.writeFileSync(this.file, JSON.stringify(this.claims, null, 1)); }
  private must(id: string) { const c = this.get(id); if (!c) throw new RequestError(`unknown claim ${id}`, 404); return c; }

  /** `i` may come straight from a request body, so every field is checked here. */
  async propose(i: ProposalInput): Promise<TransferClaim> {
    for (const k of ["documentUrl", "documentBase64", "documentContentType"] as const)
      if (i[k] !== undefined && typeof i[k] !== "string") throw new RequestError(`${k} must be a string`);
    const fee = String(i.feeEur ?? "");
    if (!/^\d+$/.test(fee) || BigInt(fee) === 0n) throw new RequestError("feeEur must be a positive whole number of euros");
    const player = text(i.player, "player"), source = text(i.source, "source"), proposer = text(i.proposer, "proposer");
    let body: Buffer, contentType = mediaType(i.documentContentType);
    if (i.documentBase64) body = Buffer.from(i.documentBase64, "base64");
    else if (i.documentUrl) {
      // private hosts only on a local validator, where the end-to-end test serves its document from 127.0.0.1
      const d = await downloadDocument(i.documentUrl, { allowPrivate: DOCUMENTS_ALLOW_PRIVATE_HOSTS, maxBytes: MAX_DOCUMENT_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS });
      body = d.body; contentType = mediaType(d.contentType ?? i.documentContentType);
    }
    else throw new RequestError("an official document is required (documentUrl or documentBase64)");
    if (!body.length) throw new RequestError("the document is empty");
    if (body.length > MAX_DOCUMENT_BYTES) throw new RequestError("the document is larger than 10 MB", 413);
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    const id = `${Date.now().toString(36)}-${sha256.slice(0, 8)}`;
    const file = path.join(this.docs, `${id}.bin`);
    fs.writeFileSync(file, body);
    const now = new Date().toISOString();
    const c: TransferClaim = { id, player, feeEur: BigInt(fee).toString(), source, proposer, proposedAt: now,
      document: { url: i.documentUrl ?? null, file, sha256, bytes: body.length, contentType, fetchedAt: now },
      status: "PROPOSED", history: [{ at: now, status: "PROPOSED", by: proposer }] };
    this.claims.push(c); this.save();
    this.changed(c);
    return c;
  }
  get(id: string) { return this.claims.find((c) => c.id === id); }
  list() { return this.claims; }
  active() { return this.claims.find((c) => c.status === "UNDER_REVIEW" || c.status === "APPROVED" || c.status === "CARRYING"); }
  private move(c: TransferClaim, status: ClaimStatus, by: string, note?: string) {
    c.status = status; c.history.push({ at: new Date().toISOString(), status, by, note }); this.save();
    this.changed(c);
    return c;
  }
  decide(id: string, decision: "REVIEW" | "APPROVE" | "REJECT", by: string, note?: string) {
    const c = this.must(id);
    if (decision === "REVIEW") {
      if (c.status !== "PROPOSED") throw new RequestError(`claim is ${c.status}, expected PROPOSED`, 409);
      const a = this.active(); if (a) throw new RequestError(`claim ${a.id} is already ${a.status}; one claim at a time`, 409);
      return this.move(c, "UNDER_REVIEW", by, note);
    }
    if (decision === "APPROVE") {
      if (c.status !== "UNDER_REVIEW") throw new RequestError(`claim is ${c.status}; it must be UNDER_REVIEW before approval`, 409);
      return this.move(c, "APPROVED", by, note);
    }
    if (c.status !== "PROPOSED" && c.status !== "UNDER_REVIEW") throw new RequestError(`claim is ${c.status}; it can no longer be rejected`, 409);
    return this.move(c, "REJECTED", by, note);
  }
  executed(id: string, status: "CARRYING" | "DONE", patch: NonNullable<TransferClaim["execution"]>) {
    const c = this.must(id);
    c.execution = { ...c.execution, ...patch };
    return this.move(c, status, "guardian");
  }
  carryStepped(id: string) {
    const c = this.must(id);
    c.execution = { ...c.execution, steps: (c.execution?.steps ?? 0) + 1 };
    this.save();
  }
}
