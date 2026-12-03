// Files of the older per-cluster format, files that hold secrets, and limits on transfer proposals.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { requirePrivateFile } from "../../src/files.ts";
import { adoptLegacyState } from "../../src/guardian/guardian.ts";
import { AdminApprovalOracle, feeProblem, type TransferClaim } from "../../src/guardian/transfer-oracle.ts";
import { PROPOSALS } from "../../src/config.ts";
import { Store } from "../../src/guardian/store.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "legacy-"));

test("a file with a secret must not be readable by other users", () => {
  const f = path.join(tmp(), "key.json");
  fs.writeFileSync(f, "[]", { mode: 0o644 });
  assert.throws(() => requirePrivateFile(f, "admin keypair", { fix: false }), /chmod 600/);
  requirePrivateFile(f, "deployment record", { fix: true });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test("an old per-cluster state file is taken over only if written after the market was created, never 'opened'", () => {
  const dir = tmp(), file = path.join(dir, "guardian-state.localnet.json");
  fs.writeFileSync(file, JSON.stringify({ opened: true, openingPrice: "5000000", events: [{ at: "2026-01-01T00:00:00Z", slot: "5", kind: "opening", detail: "old" }] }));
  assert.equal(adoptLegacyState(dir, new Store(":memory:"), Date.now() + 60_000), null, "written before the market: ignored");
  assert.ok(fs.existsSync(file), "and left as it is");
  const store = new Store(":memory:"), adopted = adoptLegacyState(dir, store, 0);
  assert.deepEqual(adopted, { openingPrice: "5000000", deficitReset: undefined });
  assert.ok(!("opened" in adopted!), "whether the market is open comes from chain");
  assert.equal(store.events().items.length, 1);
  assert.ok(fs.existsSync(`${file}.migrated`));
});

test("an active claim of an old per-cluster file is not taken over by a market that is not in a fixing", () => {
  const dir = tmp(), market = Keypair.generate().publicKey, legacy = path.join(dir, "transfer-claims.localnet.json");
  const claim = (id: string, status: TransferClaim["status"]) => ({ id, status, player: "p", feeEur: "10000000", source: "s", proposer: "x", proposedAt: "t", document: {}, history: [] });
  fs.writeFileSync(legacy, JSON.stringify([claim("a", "APPROVED"), claim("b", "DONE")]));
  const early = new AdminApprovalOracle(dir, market);
  early.adoptLegacy({ writtenAfter: Date.now() + 60_000, allowActive: true });
  assert.equal(early.list().length, 0, "written before the market: not taken over");
  const o = new AdminApprovalOracle(dir, market);
  o.adoptLegacy({ writtenAfter: 0, allowActive: false });
  assert.deepEqual(o.list().map((c) => [c.id, c.status]), [["a", "REJECTED"], ["b", "DONE"]]);
  assert.equal(o.active(), undefined);
});

test("proposals: the fee must be a price the core accepts with a usable cap; text and open proposals are bounded", async () => {
  assert.equal(feeProblem(10_000_000n), null);
  assert.match(feeProblem(1_000_000_000_001n) ?? "", /highest price the core accepts/);
  assert.match(feeProblem(26_000_000_000n) ?? "", /cap would be below one unit/);
  const o = new AdminApprovalOracle(tmp(), Keypair.generate().publicKey);
  const proposal = (n: number, player = "Player") => ({ player, feeEur: String(10_000_000 + n), source: "club statement", proposer: "tester", documentBase64: Buffer.from(`doc ${n}`).toString("base64") });
  await assert.rejects(o.propose(proposal(0, "x".repeat(101))), /player must be at most 100 characters/);
  await assert.rejects(o.propose({ ...proposal(0), feeEur: "26000000000" }), /below one unit/);
  await assert.rejects(o.propose({ ...proposal(0), documentUrl: "https://www.kap.org.tr/en/Bildirim/1" }), /not both/, "an upload never carries an address it did not come from");
  for (let n = 0; n < PROPOSALS.maxOpen; n++) await o.propose(proposal(n));
  await assert.rejects(o.propose(proposal(99)), /already wait for a decision/);
});
