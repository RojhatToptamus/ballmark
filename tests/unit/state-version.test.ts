// A rollback starts an older release on data that a newer release wrote. The store's state version makes the older
// guardian refuse data it would read wrongly, instead of running on it (deploy/README.md, "State written by a newer
// release").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { STATE_VERSION, Store } from "../../src/guardian/store.ts";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "store-")), "store.sqlite");

test("a new store gets this release's state version; the same version starts again", () => {
  const s = new Store(file());
  s.claimStateVersion();
  assert.equal(s.meta<number>("stateVersion"), STATE_VERSION);
  s.claimStateVersion();
  s.close();
});

test("a store of an older release (no version) is taken over", () => {
  const s = new Store(file());
  s.setMeta("guardian", { opened: true });
  s.claimStateVersion();
  assert.equal(s.meta<number>("stateVersion"), STATE_VERSION);
  assert.deepEqual(s.meta("guardian"), { opened: true });
  s.close();
});

test("a store written by a newer release is refused and left unchanged", () => {
  const f = file(), s = new Store(f);
  s.setMeta("stateVersion", STATE_VERSION + 1);
  assert.throws(() => s.claimStateVersion(), /written by a newer release/);
  assert.equal(s.meta<number>("stateVersion"), STATE_VERSION + 1);
  s.close();
});
