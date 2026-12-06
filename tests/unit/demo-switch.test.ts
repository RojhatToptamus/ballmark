// The operator's switch for self-service transfer fees: operator session only, fictional market only, stored in the
// guardian's store (it survives a restart), every change in the audit log. GET /config publishes `active` as
// transfers.autoSubmit (the same function); it reads the chain, so this test reads the operator route.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import type { AddressInfo } from "net";
import { Keypair } from "@solana/web3.js";
import { hashPassword } from "../../src/guardian/auth.ts";
import { startApi } from "../../src/guardian/api.ts";
import { Store } from "../../src/guardian/store.ts";
import type { Deployment } from "../../src/deployment.ts";
import type { Guardian } from "../../src/guardian/guardian.ts";
import type { Faucet } from "../../src/guardian/faucet.ts";

const USER = "op-test", PASSWORD = crypto.randomBytes(18).toString("base64url"), HASH = await hashPassword(PASSWORD);

async function server(store: Store, fictional: boolean) {
  const pk = () => Keypair.generate().publicKey;
  const d = { percolator: pk(), limitMatcher: pk(), dex: pk(), mint: pk(), vault: pk(), market: pk(), marketId: 1n, player: { name: "P", club: null, position: null, fictional } } as unknown as Deployment;
  const g = { d, store, chain: { conn: { rpcEndpoint: "http://127.0.0.1:9" }, payer: Keypair.generate() }, state: { opened: true }, admin: Keypair.generate(),
    oracle: { list: () => [], get: () => undefined, relayBalance: async () => null } } as unknown as Guardian;
  const api = startApi([g], { host: "127.0.0.1", port: 0, operator: { username: USER, passwordHash: HASH }, publicRpc: "http://127.0.0.1:9", faucet: {} as Faucet });
  await new Promise((r) => api.once("listening", r));
  const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`, host = new URL(base).host;
  const call = async (method: string, p: string, o: { body?: unknown; cookie?: string } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", origin: `http://${host}`, "sec-fetch-site": "same-origin", ...(o.cookie ? { cookie: o.cookie } : {}) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };
  const login = async () => (await call("POST", "/auth/login", { body: { username: USER, password: PASSWORD } })).cookie!;
  return { api, call, login };
}

test("the switch: session required, stored with who and when, audited, published, kept after a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-switch-")), store = new Store(path.join(dir, "store.sqlite"));
  let s = await server(store, true);
  try {
    assert.equal((await s.call("GET", "/admin/demo-transfers")).status, 401);
    assert.equal((await s.call("POST", "/admin/demo-transfers", { body: { enabled: true } })).status, 401);
    const cookie = await s.login();
    const off = await s.call("GET", "/admin/demo-transfers", { cookie });
    assert.deepEqual([off.body.enabled, off.body.active, off.body.usage], [false, false, { submissions24h: 0, weiSpent24h: "0", openBonds: 0 }], "off by default");
    assert.equal((await s.call("POST", "/admin/demo-transfers", { cookie, body: { enabled: "yes" } })).status, 400);
    const on = await s.call("POST", "/admin/demo-transfers", { cookie, body: { enabled: true } });
    assert.deepEqual([on.status, on.body.enabled, on.body.active, on.body.changedBy], [200, true, true, USER]);
    assert.ok(Date.now() - Date.parse(on.body.changedAt) < 10_000);
  } finally { s.api.close(); }
  // a restart (a deployment) keeps the setting: it is in the store
  s = await server(store, true);
  try {
    const cookie = await s.login();
    assert.equal((await s.call("GET", "/admin/demo-transfers", { cookie })).body.active, true, "still on after the restart");
    const off = await s.call("POST", "/admin/demo-transfers", { cookie, body: { enabled: false } });
    assert.deepEqual([off.body.enabled, off.body.active], [false, false]);
  } finally { s.api.close(); }
  const changes = store.audit().filter((e) => e.kind === "action").map((e) => `${e.username} ${e.ok ? "ok" : "refused"} ${e.detail}`).reverse();
  assert.deepEqual(changes, [`${USER} ok turn self-service transfer fees on`, `${USER} ok turn self-service transfer fees off`]);
  assert.ok(store.audit().every((e) => typeof e.at === "string" && e.at.length > 0), "each entry has its time");
});

test("a real player's market refuses the switch, and the refusal is audited", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-switch-")), store = new Store(path.join(dir, "store.sqlite"));
  const s = await server(store, false);
  try {
    const cookie = await s.login();
    const r = await s.call("POST", "/admin/demo-transfers", { cookie, body: { enabled: true } });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /only on a market of a fictional player/);
    assert.equal((await s.call("GET", "/admin/demo-transfers", { cookie })).body.active, false);
    assert.match(store.audit()[0].detail, /refused|fictional/);
    assert.equal(store.audit()[0].ok, false);
  } finally { s.api.close(); }
});
