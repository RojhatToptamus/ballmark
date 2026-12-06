// GUARDIAN_CHECK_CONFIG=1 pnpm guardian: checks the configuration and exits 0 or 1 without starting anything, and
// prints the names of the checks only, never a value.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "child_process";
import http from "http";
import { promisify } from "util";
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { hashPassword } from "../../src/guardian/password.ts";
import { ROOT } from "../../src/config.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-config-"));
const keypair = path.join(dir, "admin-keypair.json");
fs.writeFileSync(keypair, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const contract = "0x" + "ab".repeat(20);
const pk = () => Keypair.generate().publicKey.toBase58();
const record = {
  rpc: "http://127.0.0.1:9", createdAt: "2026-12-05T00:00:00Z", player: { name: "Test", club: null, position: null, fictional: true },
  percolator: pk(), limitMatcher: pk(), dex: pk(), mint: pk(), vault: pk(), feeVault: pk(), keeperToken: pk(), market: pk(), marketId: "1", signatures: {},
  oracle: { oracleProgram: pk(), oracleConfig: pk(), oracleAuthority: pk(), feedProgram: pk(), feed: pk(), percolator: pk(), market: pk(), wormhole: pk(),
    emitterChain: 10002, emitterAddress: "0".repeat(24) + "ab".repeat(20) },
};
fs.writeFileSync(path.join(dir, "deployment.devnet.json"), JSON.stringify(record), { mode: 0o600 });
const PASSWORD_HASH = await hashPassword("a test password for this run only");
const base = {
  PATH: process.env.PATH!, HOME: process.env.HOME!, GUARDIAN_CHECK_CONFIG: "1", SOLANA_CLUSTER: "devnet",
  // nothing listens on port 9: the node is not reachable, so SOLANA_CLUSTER names the cluster
  SOLANA_RPC_URL: "http://127.0.0.1:9/private-key-in-url", PUBLIC_RPC_URL: "https://api.devnet.solana.com", BALLMARK_DATA: dir, ADMIN_KEYPAIR: keypair,
  ADMIN_USER: "desk-operator", ADMIN_PASSWORD_HASH: PASSWORD_HASH, EVM_RPC_URL: "http://127.0.0.1:9/evm-key", EVM_PRIVATE_KEY: "0x" + "11".repeat(32), TRANSFER_FEE_ORACLE: contract,
};
function run(env: Record<string, string | undefined>) {
  const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/guardian.ts"], { cwd: ROOT, env: Object.fromEntries(Object.entries({ ...base, ...env }).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
  const out = r.stdout + r.stderr;
  // no value of the environment appears in the output
  for (const secret of ["private-key-in-url", "evm-key", "11".repeat(32), PASSWORD_HASH.slice(30), keypair, dir, "SECRETVALUE"]) assert.ok(!out.includes(secret), `the output names a value: ${secret}`);
  return { code: r.status, lines: r.stdout.trim().split("\n") };
}

test("a complete configuration passes, and nothing starts", () => {
  const r = run({});
  assert.equal(r.code, 0, r.lines.join("\n"));
  assert.equal(r.lines.at(-1), "configuration check: all 7 checks passed");
  assert.equal(r.lines.filter((l) => l.startsWith("ok ")).length, 7);
});

test("missing or invalid operator credentials fail their check, by name only", () => {
  for (const env of [{ ADMIN_USER: undefined }, { ADMIN_PASSWORD_HASH: undefined }, { ADMIN_PASSWORD_HASH: "$argon2id$SECRETVALUE" }, { ADMIN_USER: "admin" },
    { ADMIN_PASSWORD: "a plain password off localnet" }]) {
    const r = run(env);
    assert.equal(r.code, 1, JSON.stringify(env));
    assert.ok(r.lines.some((l) => /^FAILED +operator account/.test(l)), r.lines.join("\n"));
    assert.equal(r.lines.at(-1), "configuration check: 1 of 7 checks did not pass");
  }
});

test("other refused settings: the keypair mode, a partial relay, another contract, a missing public endpoint, an unknown cluster", () => {
  fs.chmodSync(keypair, 0o644);
  try { assert.ok(run({}).lines.some((l) => /^FAILED +admin keypair/.test(l))); } finally { fs.chmodSync(keypair, 0o600); }
  assert.ok(run({ EVM_PRIVATE_KEY: undefined }).lines.some((l) => /^FAILED +EVM relay/.test(l)));
  assert.ok(run({ TRANSFER_FEE_ORACLE: "0x" + "cd".repeat(20) }).lines.some((l) => /^FAILED +EVM relay/.test(l)));
  assert.ok(run({ PUBLIC_RPC_URL: undefined }).lines.some((l) => /^FAILED +PUBLIC_RPC_URL/.test(l)));
  const bad = run({ SOLANA_CLUSTER: "SECRETVALUE" });
  assert.equal(bad.code, 1);
  assert.match(bad.lines[0], /^FAILED +environment/);
  assert.equal(bad.lines.filter((l) => l.startsWith("not run")).length, 6);
});

test("READ_RPC_URL, when set, must answer getSlot and getMultipleAccounts; the output names no URL", async () => {
  const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  let refuse = "";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { method } = JSON.parse(body) as { method: string };
      const result = { getGenesisHash: devnet, getSlot: 7, getMultipleAccounts: { context: { slot: 7 }, value: [null] } }[method];
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(method === refuse ? { jsonrpc: "2.0", id: 1, error: { code: -32011, message: "not available" } } : { jsonrpc: "2.0", id: 1, result }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/?api_key=SECRETVALUE`;
  const runWith = async () => {
    const env = Object.fromEntries(Object.entries({ ...base, READ_RPC_URL: url }).filter(([, v]) => v !== undefined)) as NodeJS.ProcessEnv;
    let out = "";
    try { const r = await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/guardian.ts"], { cwd: ROOT, env, timeout: 60_000 }); out = r.stdout + r.stderr; }
    catch (e) { const x = e as { stdout?: string; stderr?: string }; out = `${x.stdout ?? ""}${x.stderr ?? ""}`; }
    assert.ok(!out.includes("SECRETVALUE"), "the output names the key");
    return out.split("\n").find((l) => l.includes("READ_RPC_URL, when set")) ?? "";
  };
  try {
    assert.match(await runWith(), /^ok /);
    refuse = "getMultipleAccounts";
    assert.match(await runWith(), /^FAILED /);
    refuse = "getSlot";
    assert.match(await runWith(), /^FAILED /);
  } finally { server.close(); }
});
