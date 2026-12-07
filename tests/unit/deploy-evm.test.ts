// The EVM deploy (pnpm deploy:evm) needs no Solana settings: without them, it stops at its own first EVM setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("the EVM deploy script loads without Solana settings", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("SOLANA_") && !k.startsWith("EVM_")));
  const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/deploy-evm.ts"], { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /set EVM_RPC_URL/, r.stderr);
  assert.doesNotMatch(r.stderr, /genesis hash|SOLANA_/, r.stderr);
});
