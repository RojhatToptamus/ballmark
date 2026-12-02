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
import { CLUSTER } from "../config.ts";

export type ClaimStatus = "PROPOSED" | "UNDER_REVIEW" | "APPROVED" | "CARRYING" | "DONE" | "REJECTED";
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
export interface ProposalInput { player: string; feeEur: string | number; source: string; proposer: string; documentUrl?: string; documentBase64?: string; documentContentType?: string }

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
}

export class AdminApprovalOracle implements TransferOracle {
  private claims: TransferClaim[] = [];
  private file: string; private docs: string;
  constructor(dir: string) {
    this.file = path.join(dir, `transfer-claims.${CLUSTER}.json`); this.docs = path.join(dir, "documents");
    fs.mkdirSync(this.docs, { recursive: true });
    if (fs.existsSync(this.file)) this.claims = JSON.parse(fs.readFileSync(this.file, "utf8"));
  }
  private save() { fs.writeFileSync(this.file, JSON.stringify(this.claims, null, 1)); }
  private must(id: string) { const c = this.get(id); if (!c) throw new Error(`unknown claim ${id}`); return c; }

  async propose(i: ProposalInput): Promise<TransferClaim> {
    const fee = BigInt(i.feeEur);
    if (fee <= 0n) throw new Error("feeEur must be a positive whole number of euros");
    if (!i.player || !i.source || !i.proposer) throw new Error("player, source and proposer are required");
    let body: Buffer, contentType = i.documentContentType ?? "application/octet-stream";
    if (i.documentBase64) body = Buffer.from(i.documentBase64, "base64");
    else if (i.documentUrl) {
      const r = await fetch(i.documentUrl);
      if (!r.ok) throw new Error(`could not download the document: HTTP ${r.status}`);
      body = Buffer.from(await r.arrayBuffer()); contentType = r.headers.get("content-type") ?? contentType;
    } else throw new Error("an official document is required (documentUrl or documentBase64)");
    if (!body.length) throw new Error("the document is empty");
    const sha256 = crypto.createHash("sha256").update(body).digest("hex");
    const id = `${Date.now().toString(36)}-${sha256.slice(0, 8)}`;
    const file = path.join(this.docs, `${id}.bin`);
    fs.writeFileSync(file, body);
    const now = new Date().toISOString();
    const c: TransferClaim = { id, player: i.player, feeEur: fee.toString(), source: i.source, proposer: i.proposer, proposedAt: now,
      document: { url: i.documentUrl ?? null, file, sha256, bytes: body.length, contentType, fetchedAt: now },
      status: "PROPOSED", history: [{ at: now, status: "PROPOSED", by: i.proposer }] };
    this.claims.push(c); this.save();
    return c;
  }
  get(id: string) { return this.claims.find((c) => c.id === id); }
  list() { return this.claims; }
  active() { return this.claims.find((c) => c.status === "UNDER_REVIEW" || c.status === "APPROVED" || c.status === "CARRYING"); }
  private move(c: TransferClaim, status: ClaimStatus, by: string, note?: string) { c.status = status; c.history.push({ at: new Date().toISOString(), status, by, note }); this.save(); return c; }
  decide(id: string, decision: "REVIEW" | "APPROVE" | "REJECT", by: string, note?: string) {
    const c = this.must(id);
    if (decision === "REVIEW") {
      if (c.status !== "PROPOSED") throw new Error(`claim is ${c.status}, expected PROPOSED`);
      const a = this.active(); if (a) throw new Error(`claim ${a.id} is already ${a.status}; one claim at a time`);
      return this.move(c, "UNDER_REVIEW", by, note);
    }
    if (decision === "APPROVE") {
      if (c.status !== "UNDER_REVIEW") throw new Error(`claim is ${c.status}; it must be UNDER_REVIEW before approval`);
      return this.move(c, "APPROVED", by, note);
    }
    if (c.status !== "PROPOSED" && c.status !== "UNDER_REVIEW") throw new Error(`claim is ${c.status}; it can no longer be rejected`);
    return this.move(c, "REJECTED", by, note);
  }
  executed(id: string, status: "CARRYING" | "DONE", patch: NonNullable<TransferClaim["execution"]>) {
    const c = this.must(id);
    c.execution = { ...c.execution, ...patch };
    return this.move(c, status, "guardian");
  }
}
