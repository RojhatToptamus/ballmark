// The RPC failover (src/sdk/rpc.ts): a connection moves down its ordered endpoints after errors within a time window, climbs back
// when a higher endpoint answers its probe, and keeps one transaction on one endpoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { failoverConnection, onOneEndpoint, rpcEndpoint, rpcFailover } from "../../src/sdk/rpc.ts";

type State = "up" | "429" | "down" | "nohistory" | "quota";
const A = "https://a.example/?api-key=SECRET-A", B = "https://b.example?api_key=SECRET-B", C = "https://c.example";
const states: Record<string, State> = {}, hits: Record<string, string[]> = {};
const real = globalThis.fetch;
/** Fake endpoints by URL. "nohistory" answers history calls with a JSON-RPC error inside HTTP 200. */
function install(s: Record<string, State>) {
  for (const k of Object.keys(states)) delete states[k];
  for (const k of Object.keys(hits)) delete hits[k];
  Object.assign(states, s);
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input), body = JSON.parse(String(init?.body)) as { id: number; method: string };
    (hits[url] ??= []).push(body.method);
    const answer = (x: object, status = 200) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, ...x }), { status, headers: { "content-type": "application/json" } });
    if (states[url] === "down") throw new TypeError("fetch failed");
    if (states[url] === "quota" && body.method !== "getSlot") return answer({ error: { code: -32429, message: "rate limit exceeded" } }, 429);
    if (states[url] === "429") return answer({ error: { code: -32429, message: "rate limit exceeded" } }, 429);
    if (states[url] === "nohistory" && /getSignaturesForAddress|getTransaction/.test(body.method)) return answer({ error: { code: -32011, message: "Transaction history is not available from this node" } });
    if (body.method === "sendTransaction") return answer({ error: { code: -32002, message: "Transaction simulation failed" } });
    return answer({ result: Object.keys(states).indexOf(url) + 1 });
  }) as typeof fetch;
}
const endpoints = () => [
  { name: "primary", endpoint: rpcEndpoint(A, 0, { retries: 0 }) },
  { name: "secondary", endpoint: rpcEndpoint(B, 0, { retries: 0 }) },
  { name: "public", endpoint: rpcEndpoint(C, 0, { retries: 0 }) },
];
const call = (f: typeof fetch, method = "getSlot") => f("https://ignored.example", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) }).then((r) => r.status, () => "error");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("three errors within the window move to the next endpoint, also with answers in between; spread wider, they do not", async () => {
  install({ [A]: "429", [B]: "up", [C]: "up" });
  const log: string[] = [], f = rpcFailover(endpoints(), { log: (m) => log.push(m) });
  try {
    assert.equal(await call(f.fetch), 200, "the failed request is answered by the next endpoint");
    await call(f.fetch);
    states[A] = "up"; await call(f.fetch); await call(f.fetch); states[A] = "429";
    assert.equal(f.level(), "primary");
    await call(f.fetch);
    assert.equal(f.level(), "secondary");
    assert.equal(hits[B].length, 3, "three retries, one per failed request");
    assert.equal(await call(f.fetch), 200);
    assert.equal(hits[B].length, 4);
    assert.match(log[0], /^RPC primary → secondary: 3 errors within 60 s, the last HTTP 429$/);
  } finally { f.stop(); globalThis.fetch = real; }
  install({ [A]: "429", [B]: "up", [C]: "up" });
  const g = rpcFailover(endpoints(), { windowMs: 50 });
  try {
    for (let i = 0; i < 4; i++) { await call(g.fetch); await sleep(30); }
    assert.equal(g.level(), "primary");
  } finally { g.stop(); globalThis.fetch = real; }
});

test("a JSON-RPC error inside HTTP 200 counts (an endpoint without history), also between answers; a failed simulation does not", async () => {
  install({ [A]: "nohistory", [B]: "up", [C]: "up" });
  const f = rpcFailover(endpoints());
  try {
    for (let i = 0; i < 5; i++) await call(f.fetch, "sendTransaction");
    assert.equal(f.level(), "primary");
    // an indexer poll: slot and account answer, the history call fails
    for (let i = 0; i < 3; i++) { await call(f.fetch, "getSlot"); await call(f.fetch, "getAccountInfo"); await call(f.fetch, "getSignaturesForAddress"); }
    assert.equal(f.level(), "secondary");
  } finally { f.stop(); globalThis.fetch = real; }
});

test("down to the last endpoint, never below it, then back up to the highest one whose probe answers", async () => {
  install({ [A]: "down", [B]: "429", [C]: "up" });
  const log: string[] = [], f = rpcFailover(endpoints(), { probeMs: 40, log: (m) => log.push(m) });
  try {
    for (let i = 0; i < 3; i++) await call(f.fetch);
    for (let i = 0; i < 3; i++) await call(f.fetch);
    assert.equal(f.level(), "public");
    states[C] = "429";
    for (let i = 0; i < 5; i++) await call(f.fetch);
    assert.equal(f.level(), "public");
    states[C] = "up"; states[B] = "up";
    await sleep(120);
    assert.equal(f.level(), "secondary", "the primary is still down");
    states[A] = "up";
    await sleep(120);
    assert.equal(f.level(), "primary");
    assert.ok(log.every((m) => !/SECRET|example/.test(m)), "no URL or key in the log");
  } finally { f.stop(); globalThis.fetch = real; }
});

test("one transaction stays on the endpoint it started on, also when the connection moves meanwhile", async () => {
  install({ [A]: "up", [B]: "up", [C]: "up" });
  const f = rpcFailover(endpoints()), conn = failoverConnection("https://nominal.example", f);
  try {
    const tx = onOneEndpoint(conn);
    assert.notEqual(tx, conn);
    states[A] = "429";
    for (let i = 0; i < 3; i++) await conn.getSlot().catch(() => null);
    assert.equal(f.level(), "secondary");
    states[A] = "up";
    assert.equal(await tx.getSlot(), 1, "the transaction's connection still uses the primary");
    assert.equal(await conn.getSlot(), 2, "the connection itself uses the secondary");
    const plain = new (conn.constructor as typeof import("@solana/web3.js").Connection)("https://plain.example");
    assert.equal(onOneEndpoint(plain), plain, "any other connection is used as it is");
  } finally { f.stop(); globalThis.fetch = real; }
});

test("missing endpoints are left out, and a single endpoint never moves", async () => {
  install({ [A]: "429" });
  const f = rpcFailover([{ name: "primary", endpoint: rpcEndpoint(A, 0, { retries: 0 }) }, { name: "secondary", endpoint: null }, { name: "public", endpoint: null }]);
  try {
    for (let i = 0; i < 5; i++) await call(f.fetch);
    assert.equal(f.level(), "primary");
    assert.throws(() => rpcFailover([{ name: "primary", endpoint: null }]), /at least one endpoint/);
  } finally { f.stop(); globalThis.fetch = real; }
});

test("an endpoint whose probe answers but whose other calls fail is tried less and less often", async () => {
  install({ [A]: "quota", [B]: "up", [C]: "up" });
  const log: string[] = [], f = rpcFailover(endpoints(), { probeMs: 20, maxProbeMs: 160, windowMs: 300, log: (m) => log.push(m) });
  try {
    const t0 = Date.now();
    while (Date.now() - t0 < 700) { await call(f.fetch, "getProgramAccounts"); await sleep(5); }
    const climbs = log.filter((m) => /its probe answered/.test(m)).length;
    assert.ok(climbs >= 2 && climbs <= 6, `${climbs} climbs in 700 ms (a fixed 20 ms probe would give about 30)`);
    assert.ok(log.some((m) => /next probe in 0\.16 s$/.test(m)), log.join("\n"));
  } finally { f.stop(); globalThis.fetch = real; }
});

test("a failed request is retried once on the next endpoint only; a transaction's pinned fetch is never retried elsewhere", async () => {
  install({ [A]: "429", [B]: "429", [C]: "up" });
  const f = rpcFailover(endpoints());
  try {
    assert.equal(await call(f.fetch), 429, "the next endpoint's answer, even when it fails too");
    assert.deepEqual([hits[A]?.length, hits[B]?.length, hits[C]?.length], [1, 1, undefined]);
    assert.equal(await call(f.pin()), 429);
    assert.deepEqual([hits[A].length, hits[B].length], [2, 1], "no retry of the pinned fetch");
    states[A] = "up";
    assert.equal(await call(f.fetch, "sendTransaction"), 200, "a simulation failure (-32002) is an answer, not retried");
    assert.equal(hits[B].length, 1);
  } finally { f.stop(); globalThis.fetch = real; }
  install({ [A]: "down", [B]: "up", [C]: "up" });
  const g = rpcFailover(endpoints());
  try {
    assert.equal(await call(g.fetch), 200, "an unreachable endpoint is retried on the next one");
  } finally { g.stop(); globalThis.fetch = real; }
});
