// Operator sign-in: the account checks, argon2id verification, the failure limit, the cookie, sessions, and the
// operator routes of the real API server (without a session, from another origin, CORS headers).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import http from "http";
import type { AddressInfo } from "net";
import { Keypair } from "@solana/web3.js";
import { Auth, checkPasswordHash, checkUsername, hashPassword, LOCKOUT_MS, operatorFromEnv, SESSION_TTL_MS, type AuditEntry } from "../../src/guardian/auth.ts";
import { startApi } from "../../src/guardian/api.ts";
import { Store } from "../../src/guardian/store.ts";
import type { Deployment } from "../../src/deployment.ts";
import type { Guardian } from "../../src/guardian/guardian.ts";
import type { Faucet } from "../../src/guardian/faucet.ts";

const USER = "op-test", PASSWORD = crypto.randomBytes(18).toString("base64url");
const HASH = await hashPassword(PASSWORD);
const req = (cookie?: string) => ({ headers: cookie ? { cookie } : {} }) as http.IncomingMessage;
const pair = (setCookie: string) => setCookie.split(";")[0];

test("the account: a custom username and an argon2id hash with current parameters", async () => {
  for (const bad of [undefined, "", "admin", "Admin", "ROOT", "ab", "has space", "x".repeat(65)]) assert.throws(() => checkUsername(bad), /ADMIN_USER/, String(bad));
  assert.equal(checkUsername("match-desk"), "match-desk");
  assert.match(HASH, /^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
  assert.equal(checkPasswordHash(HASH), HASH);
  for (const bad of [undefined, "", "plain password", HASH.replace("argon2id", "argon2i"), "$2b$12$abcdefghijklmnopqrstuuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0",
    HASH.replace("m=65536,t=3", "m=4096,t=3"), HASH.replace("t=3", "t=1")])
    assert.throws(() => checkPasswordHash(bad), /ADMIN_PASSWORD_HASH/, String(bad));
  await assert.rejects(hashPassword("fifteen-chars!!"), /at least 16/);
});

test("the account from the environment: required off localnet, a plain password on localnet only", async () => {
  await assert.rejects(operatorFromEnv({}, false), /ADMIN_USER/);
  await assert.rejects(operatorFromEnv({ ADMIN_USER: USER }, false), /ADMIN_PASSWORD_HASH/);
  await assert.rejects(operatorFromEnv({ ADMIN_USER: USER, ADMIN_PASSWORD_HASH: "nope" }, false), /not an argon2id hash/);
  await assert.rejects(operatorFromEnv({ ADMIN_USER: "admin", ADMIN_PASSWORD_HASH: HASH }, false), /custom name/);
  await assert.rejects(operatorFromEnv({ ADMIN_USER: USER, ADMIN_PASSWORD_HASH: HASH, ADMIN_PASSWORD: PASSWORD }, false), /localnet test accounts only/);
  assert.deepEqual(await operatorFromEnv({ ADMIN_USER: USER, ADMIN_PASSWORD_HASH: HASH }, false), { username: USER, passwordHash: HASH });
  assert.equal(await operatorFromEnv({}, true), null, "localnet without an account: operator actions are refused");
  const local = await operatorFromEnv({ ADMIN_USER: USER, ADMIN_PASSWORD: PASSWORD }, true);
  assert.equal(checkPasswordHash(local!.passwordHash), local!.passwordHash);
  await assert.rejects(operatorFromEnv({ ADMIN_USER: USER, ADMIN_PASSWORD: "too short" }, true), /at least 16/);
});

function auth(secure: boolean) {
  let now = Date.parse("2026-12-05T12:00:00Z");
  const log: AuditEntry[] = [];
  const a = new Auth({ username: USER, passwordHash: HASH }, { secure, audit: (e) => log.push(e), now: () => now });
  return { a, log, advance: (ms: number) => { now += ms; } };
}

test("the hash verifies the right password only; a wrong username and a wrong password get the same answer", async () => {
  const { a, log } = auth(true);
  const wrongUser = await a.login("someone", PASSWORD, "1.1.1.1"), wrongPassword = await a.login(USER, PASSWORD + "x", "1.1.1.1");
  assert.deepEqual(wrongUser, { ok: false });
  assert.deepEqual(wrongPassword, { ok: false });
  assert.deepEqual(await a.login(USER, "", "1.1.1.1"), { ok: false });
  assert.deepEqual(await a.login(undefined, undefined, "1.1.1.1"), { ok: false });
  assert.equal((await a.login(USER, PASSWORD, "1.1.1.1")).ok, true);
  assert.deepEqual(log.map((e) => [e.username, e.ok, e.client, e.detail]), [
    ["(unknown)", false, "1.1.1.1", "wrong username or password"], [USER, false, "1.1.1.1", "wrong username or password"],
    [USER, false, "1.1.1.1", "wrong username or password"], ["(unknown)", false, "1.1.1.1", "wrong username or password"], [USER, true, "1.1.1.1", "signed in"],
  ], "a name other than the account's is not logged");
  // the argon2 verification runs for a wrong username too: both failures take about as long as a correct sign-in
  const time = async (u: string, p: string) => { const t = process.hrtime.bigint(); await a.login(u, p, "2.2.2.2"); return Number(process.hrtime.bigint() - t) / 1e6; };
  const right = await time(USER, PASSWORD), wrong = await time("someone", PASSWORD);
  assert.ok(wrong > right / 3, `a wrong username took ${wrong.toFixed(1)} ms, a correct sign-in ${right.toFixed(1)} ms`);
});

test("after 5 failed attempts from one address, attempts are refused for 15 minutes; then the limit resets", async () => {
  const { a, advance } = auth(true);
  for (let n = 0; n < 5; n++) assert.deepEqual(await a.login(USER, "wrong password 123", "9.9.9.9"), { ok: false });
  assert.deepEqual(await a.login(USER, PASSWORD, "9.9.9.9"), { ok: false, retryAfterSeconds: 900 }, "the sixth attempt is refused, even with the right password");
  assert.equal((await a.login(USER, PASSWORD, "8.8.8.8")).ok, true, "another address is not affected");
  advance(LOCKOUT_MS - 60_000);
  assert.deepEqual(await a.login(USER, PASSWORD, "9.9.9.9"), { ok: false, retryAfterSeconds: 60 });
  advance(60_000);
  assert.equal((await a.login(USER, PASSWORD, "9.9.9.9")).ok, true, "after 15 minutes the address may try again");
  // a success clears the count; failures spread over more than 15 minutes do not add up
  for (let n = 0; n < 4; n++) await a.login(USER, "wrong password 123", "7.7.7.7");
  await a.login(USER, PASSWORD, "7.7.7.7");
  for (let n = 0; n < 4; n++) await a.login(USER, "wrong password 123", "7.7.7.7");
  advance(LOCKOUT_MS);
  assert.deepEqual(await a.login(USER, "wrong password 123", "7.7.7.7"), { ok: false }, "the earlier failures left the window");
  // an IPv6 client counts by its /64 network
  for (let n = 0; n < 5; n++) await a.login(USER, "wrong password 123", "2001:db8:1:2::1");
  assert.equal((await a.login(USER, PASSWORD, "2001:db8:1:2::ffff")).ok, false);
});

test("the cookie: a random 32-byte id, HttpOnly, Secure, SameSite=Strict, Path=/, one hour; Secure off on localnet", async () => {
  const r = await auth(true).a.login(USER, PASSWORD, "1.1.1.1");
  assert.ok(r.ok);
  const [first, ...attrs] = r.cookie.split("; ");
  const [name, id] = first.split("=");
  assert.equal(name, "__Host-ballmark_session");
  assert.equal(Buffer.from(id, "base64url").length, 32);
  assert.deepEqual(attrs.sort(), ["HttpOnly", "Max-Age=3600", "Path=/", "SameSite=Strict", "Secure"]);
  const local = await auth(false).a.login(USER, PASSWORD, "1.1.1.1");
  assert.ok(local.ok);
  assert.match(local.cookie, /^ballmark_session=[\w-]{43}; Path=\/; Max-Age=3600; HttpOnly; SameSite=Strict$/);
});

test("a session ends after one hour and at logout", async () => {
  const { a, advance } = auth(true);
  const r = await a.login(USER, PASSWORD, "1.1.1.1");
  assert.ok(r.ok);
  assert.equal(a.session(req(pair(r.cookie)))?.username, USER);
  assert.equal(a.session(req(`other=1; ${pair(r.cookie)}`))?.username, USER);
  assert.equal(a.session(req("__Host-ballmark_session=forged")), null);
  advance(SESSION_TTL_MS - 1);
  assert.equal(a.require(req(pair(r.cookie))), USER);
  advance(1);
  assert.equal(a.session(req(pair(r.cookie))), null, "expired after one hour");
  assert.throws(() => a.require(req(pair(r.cookie))), (e: { status?: number }) => e.status === 401);
  const s = await a.login(USER, PASSWORD, "1.1.1.1");
  assert.ok(s.ok);
  assert.equal(a.logout(req(pair(s.cookie))), "__Host-ballmark_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure");
  assert.equal(a.session(req(pair(s.cookie))), null, "signed out");
});

// ------------------------------------------------------------------ the API server's operator routes

async function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auth-api-")), store = new Store(path.join(dir, "store.sqlite"));
  const pk = () => Keypair.generate().publicKey;
  const d = { slug: "1", percolator: pk(), limitMatcher: pk(), dex: pk(), mint: pk(), vault: pk(), market: pk(), marketId: 1n } as unknown as Deployment;
  let opened = 0;
  const g = {
    d, store, chain: { conn: { rpcEndpoint: "http://127.0.0.1:9" }, payer: Keypair.generate() }, state: { opened: true },
    oracle: { get: (id: string) => (id === "c1" ? { id } : undefined), list: () => [], decide: async () => { throw new Error("not in this test"); } },
    open: async () => { opened++; }, marketState: async () => ({ phase: "OPEN" }),
  } as unknown as Guardian;
  const api = startApi([g], { host: "127.0.0.1", port: 0, operator: { username: USER, passwordHash: HASH }, publicRpc: "http://127.0.0.1:9", faucet: {} as Faucet });
  await new Promise((r) => api.once("listening", r));
  const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  const call = async (method: string, p: string, o: { body?: unknown; headers?: Record<string, string> } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", ...o.headers }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  return { api, store, call, base, opened: () => opened };
}

test("operator routes: 401 without a session, 403 from another origin, no CORS; public routes keep their CORS", async () => {
  const { api, store, call, base, opened } = await server();
  try {
    for (const p of ["/admin/open", "/m/1/admin/open", "/m/1/admin/retire", "/fixings/c1/review", "/fixings/c1/reject", "/fixings/c1/approve", "/fixings/c1/%72eview", "/%61dmin/open"]) {
      const r = await call("POST", p, { body: {} });
      assert.equal(r.status, 401, p);
      assert.equal(r.headers.get("access-control-allow-origin"), null, p);
    }
    assert.deepEqual((await call("GET", "/auth/session")).body, { signedIn: false });
    const check0 = await call("GET", "/auth/check");
    assert.equal(check0.status, 401, "the proxy's check refuses a request without a session");
    assert.equal(check0.headers.get("access-control-allow-origin"), null);

    const host = new URL(base).host;
    const wrongUser = await call("POST", "/auth/login", { body: { username: "nobody", password: PASSWORD } });
    const wrongPassword = await call("POST", "/auth/login", { body: { username: USER, password: "not the password 1" } });
    assert.equal(wrongUser.status, 401);
    assert.deepEqual([wrongUser.status, wrongUser.body], [wrongPassword.status, wrongPassword.body], "the answer does not say which part was wrong");
    assert.equal(wrongUser.headers.get("set-cookie"), null);
    assert.equal((await call("POST", "/auth/login", { body: { username: USER, password: PASSWORD }, headers: { origin: "https://evil.example" } })).status, 403, "a sign-in from another site");

    const login = await call("POST", "/auth/login", { body: { username: USER, password: PASSWORD }, headers: { origin: `http://${host}`, "sec-fetch-site": "same-origin" } });
    assert.equal(login.status, 200);
    assert.equal(login.body.username, USER);
    assert.equal(login.headers.get("access-control-allow-origin"), null);
    assert.equal(login.headers.get("cache-control"), "no-store");
    const cookie = pair(login.headers.get("set-cookie")!);
    assert.match(cookie, /^ballmark_session=/, "localnet: no Secure flag, no __Host- prefix");
    assert.equal((await call("GET", "/auth/session", { headers: { cookie } })).body.username, USER);
    const check1 = await call("GET", "/auth/check", { headers: { cookie } });
    assert.deepEqual([check1.status, check1.body], [204, null], "the proxy's check accepts the session, with no body");
    for (const h of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }] as Record<string, string>[])
      assert.equal((await call("GET", "/auth/check", { headers: { cookie, ...h } })).status, 403, `the proxy's check refuses ${JSON.stringify(h)}`);

    const foreign: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: `https://${host}` }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }];
    for (const h of foreign) assert.equal((await call("POST", "/admin/open", { body: {}, headers: { cookie, ...h } })).status, 403, JSON.stringify(h));
    assert.equal(opened(), 0, "nothing ran for a refused request");
    const open = await call("POST", "/admin/open", { body: {}, headers: { cookie, origin: `http://${host}` } });
    assert.equal(open.status, 200);
    assert.equal(opened(), 1);
    assert.equal(open.headers.get("access-control-allow-origin"), null);

    // preflight: the operator routes answer without CORS headers, so a browser on another site never sends the request
    const pre = await fetch(base + "/admin/open", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    assert.equal(pre.headers.get("access-control-allow-origin"), null);
    assert.equal(pre.headers.get("access-control-allow-credentials"), null);
    const pub = await fetch(base + "/fixings", { method: "OPTIONS" });
    assert.equal(pub.headers.get("access-control-allow-origin"), "*");
    assert.equal(pub.headers.get("access-control-allow-headers"), "content-type");
    assert.equal((await call("GET", "/fixings")).headers.get("access-control-allow-origin"), "*");

    const out = await call("POST", "/auth/logout", { body: {}, headers: { cookie } });
    assert.match(out.headers.get("set-cookie")!, /^ballmark_session=; Path=\/; Max-Age=0/);
    assert.equal((await call("POST", "/admin/open", { body: {}, headers: { cookie } })).status, 401, "the session ended at logout");
    assert.equal((await call("GET", "/auth/check", { headers: { cookie } })).status, 401, "the proxy's check refuses the ended session");

    // the audit: every sign-in and every operator action, with the username, the client and the time; in the store only
    const audit = store.audit().reverse().map((e) => `${e.kind} ${e.username} ${e.client} ${e.ok ? "ok" : "refused"} ${e.detail}`);
    assert.deepEqual(audit, [
      "login (unknown) 127.0.0.1 refused wrong username or password",
      `login ${USER} 127.0.0.1 refused wrong username or password`,
      `login ${USER} 127.0.0.1 ok signed in`,
      `action ${USER} 127.0.0.1 ok open market 1`,
      `logout ${USER} 127.0.0.1 ok signed out`,
    ]);
    assert.ok(store.audit().every((e) => !Number.isNaN(Date.parse(e.at))));
    for (const p of ["/audit", "/admin/audit", "/auth/audit"]) assert.equal((await call("GET", p)).status, 404, p);
  } finally {
    api.close();
    store.close();
  }
});

test("the sixth failed sign-in from one address gets 429 with retry-after", async () => {
  const { api, store, call } = await server();
  try {
    for (let n = 0; n < 5; n++) assert.equal((await call("POST", "/auth/login", { body: { username: USER, password: `wrong password ${n}xx` } })).status, 401);
    const sixth = await call("POST", "/auth/login", { body: { username: USER, password: PASSWORD } });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.headers.get("retry-after"), "900");
    assert.equal(sixth.body.retryAfterSeconds, 900);
    assert.equal(sixth.headers.get("set-cookie"), null);
  } finally {
    api.close();
    store.close();
  }
});
