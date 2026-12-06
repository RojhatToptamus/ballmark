// Files of the older per-cluster format, files that hold secrets, and limits on transfer proposals.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { requirePrivateFile } from "../../src/files.ts";
import { adoptLegacyState } from "../../src/guardian/guardian.ts";
import { UmaTransferOracle, feeProblem } from "../../src/guardian/transfer-oracle.ts";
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

test("claims: nobody approves a fee, only a proposal can be dropped, and without an EVM connection nothing is submitted", async () => {
  const o = new UmaTransferOracle(tmp(), Keypair.generate().publicKey);
  const c = await o.propose({ player: "Player", feeUsd: "10000000", source: "club statement", proposer: "tester", documentBase64: Buffer.from("doc").toString("base64") });
  await assert.rejects(o.decide(c.id, "APPROVE", "admin"), /UMA decides/);
  await assert.rejects(o.decide(c.id, "REVIEW", "admin"), /no EVM connection/);
  assert.equal(o.active(), undefined, "a proposal is not an active claim");
  await o.advance(); // no EVM connection: nothing to do
  assert.equal((await o.decide(c.id, "REJECT", "admin", "not official")).status, "REJECTED");
  await assert.rejects(o.decide(c.id, "REJECT", "admin"), /only a proposal that was not submitted/);
});

test("proposals: the fee must be a price the core accepts with a usable cap; text and open proposals are bounded", async () => {
  assert.equal(feeProblem(10_000_000n), null);
  assert.match(feeProblem(1_000_000_000_001n) ?? "", /highest price the core accepts/);
  assert.match(feeProblem(26_000_000_000n) ?? "", /cap would be below one unit/);
  const o = new UmaTransferOracle(tmp(), Keypair.generate().publicKey);
  const proposal = (n: number, player = "Player") => ({ player, feeUsd: String(10_000_000 + n), source: "club statement", proposer: "tester", documentBase64: Buffer.from(`doc ${n}`).toString("base64") });
  await assert.rejects(o.propose(proposal(0, "x".repeat(101))), /player must be at most 100 characters/);
  await assert.rejects(o.propose({ ...proposal(0), feeUsd: "26000000000" }), /below one unit/);
  await assert.rejects(o.propose({ ...proposal(0), documentUrl: "https://www.kap.org.tr/en/Bildirim/1" }), /not both/, "an upload never carries an address it did not come from");
  for (let n = 0; n < PROPOSALS.maxOpen; n++) await o.propose(proposal(n));
  await assert.rejects(o.propose(proposal(99)), /already wait/);
});
