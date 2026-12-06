// One API for several markets: each market's routes answer under /m/<slug>/, the routes without a prefix belong to
// the first market that is not retired, an unknown slug is 404, and an action on one market leaves the others alone.
// The self-service switch is the probe: it reads and writes only the market's own store.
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

function market(slug: string, retired = false) {
  const pk = () => Keypair.generate().publicKey;
  const store = new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "markets-api-")), "store.sqlite"));
  const d = { slug, percolator: pk(), limitMatcher: pk(), dex: pk(), mint: pk(), vault: pk(), market: pk(), marketId: 1n, player: { name: slug, club: null, position: null, fictional: true } } as unknown as Deployment;
  return { d, store, chain: { conn: { rpcEndpoint: "http://127.0.0.1:9" }, payer: Keypair.generate() }, state: { opened: true, retired }, admin: Keypair.generate(),
    oracle: { list: () => [], get: () => undefined, relayBalance: async () => null } } as unknown as Guardian;
}

test("market routes: prefixed by slug, the default market is the first one not retired, unknown slugs are 404", async () => {
  const old = market("1", true), a = market("alpha"), b = market("beta");
  const api = startApi([old, a, b], { host: "127.0.0.1", port: 0, operator: { username: USER, passwordHash: HASH }, publicRpc: "http://127.0.0.1:9", faucet: {} as Faucet });
  await new Promise((r) => api.once("listening", r));
  const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`, host = new URL(base).host;
  const call = async (method: string, p: string, o: { body?: unknown; cookie?: string } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", origin: `http://${host}`, "sec-fetch-site": "same-origin", ...(o.cookie ? { cookie: o.cookie } : {}) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };
  try {
    const cookie = (await call("POST", "/auth/login", { body: { username: USER, password: PASSWORD } })).cookie!;
    assert.equal((await call("POST", "/m/beta/admin/demo-transfers", { cookie, body: { enabled: true } })).body.enabled, true);
    assert.equal((await call("GET", "/m/beta/admin/demo-transfers", { cookie })).body.enabled, true);
    assert.equal((await call("GET", "/m/alpha/admin/demo-transfers", { cookie })).body.enabled, false, "another market is not changed");
    assert.equal((await call("GET", "/m/1/admin/demo-transfers", { cookie })).body.enabled, false);
    // without a prefix: alpha, the first market that is not retired
    await call("POST", "/admin/demo-transfers", { cookie, body: { enabled: true } });
    assert.equal((await call("GET", "/m/alpha/admin/demo-transfers", { cookie })).body.enabled, true);
    assert.equal((await call("GET", "/m/1/admin/demo-transfers", { cookie })).body.enabled, false, "the retired market is not the default");
    assert.equal((await call("GET", "/m/gamma/admin/demo-transfers", { cookie })).status, 404);
    assert.equal((await call("GET", "/m/beta/nothing", { cookie })).status, 404);
    assert.equal((await call("GET", "/m/beta/admin/demo-transfers")).status, 401, "a market route needs the session like the default one");
  } finally { api.close(); }
});
