// READ_RPC_URL: the guardian's second endpoint (src/config.ts, src/chain.ts guardianFailover). It must serve the same
// cluster, and its API key appears in no message.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import { execFile } from "child_process";
import { promisify } from "util";
import { clusterOf, GENESIS, ROOT } from "../../src/config.ts";
import { redactUrls } from "../../src/redact.ts";
import { rpcFetch } from "../../src/sdk/rpc.ts";
import { cached } from "../../src/guardian/api.ts";

const KEY = "SECRETKEY0123456789";

test("an endpoint with its key in the query keeps its scheme and host only", () => {
  assert.equal(redactUrls(`fetch https://devnet.rpc.orbitflare.com?api_key=${KEY} failed`), "fetch https://devnet.rpc.orbitflare.com/… failed");
  assert.equal(redactUrls(`wss://devnet.rpc.orbitflare.com?api_key=${KEY}`), "wss://devnet.rpc.orbitflare.com/…");
  assert.throws(() => clusterOf(`https://node.example?api_key=${KEY}`, GENESIS.mainnet), (e: Error) => /mainnet-beta/.test(e.message) && !e.message.includes(KEY));
});

/** Loads src/config.ts in a child process with READ_RPC_URL at a local node that answers `genesis` (null: no node). */
async function load(genesis: string | null): Promise<{ ok: boolean; out: string }> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: genesis })); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = genesis === null ? 9 : (server.address() as { port: number }).port; // nothing listens on port 9
  const env = { PATH: process.env.PATH!, HOME: process.env.HOME!, SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "http://127.0.0.1:9", LAST_RESORT_RPC_URL: "",
    READ_RPC_URL: `http://127.0.0.1:${port}?api_key=${KEY}` };
  const code = `const c = await import("./src/config.ts"); console.log(c.READ_RPC === process.env.READ_RPC_URL ? "read endpoint set" : "read endpoint missing");`;
  try {
    const r = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { cwd: ROOT, env, timeout: 60_000 });
    return { ok: true, out: r.stdout + r.stderr };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${x.stdout ?? ""}${x.stderr ?? ""}` };
  } finally { server.close(); }
}

test("READ_RPC_URL on the same cluster, or not reachable at start, is taken", async () => {
  for (const genesis of [GENESIS.devnet, null]) {
    const r = await load(genesis);
    assert.ok(r.ok, r.out);
    assert.match(r.out, /read endpoint set/);
    assert.ok(!r.out.includes(KEY));
  }
});

test("READ_RPC_URL on another cluster stops the start, and the message names no key", async () => {
  const r = await load("7RbKvXwq5VbYaG3JqzP5rMtk1fFzS3Ttw5p8m4uE9cVd"); // a local validator's random genesis
  assert.ok(!r.ok);
  assert.match(r.out, /READ_RPC_URL serves localnet, but the guardian runs on devnet/);
  assert.ok(!r.out.includes(KEY), r.out);
  const m = await load(GENESIS.mainnet);
  assert.ok(!m.ok);
  assert.match(m.out, /mainnet-beta/);
  assert.ok(!m.out.includes(KEY), m.out);
});

/** The most requests in any 1-second window, from (time, calls) pairs. */
function peak(log: { at: number; n: number }[]): number {
  return Math.max(...log.map((a) => log.filter((b) => b.at >= a.at && b.at < a.at + 990).reduce((s, b) => s + b.n, 0)));
}

test("a burst of reads stays under the read limit, and each call of a JSON-RPC batch counts", async () => {
  const log: { at: number; n: number }[] = [];
  const fetchImpl = (async (_: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    log.push({ at: Date.now(), n: Array.isArray(body) ? body.length : 1 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 0 }), { status: 200 });
  }) as typeof fetch;
  const f = rpcFetch({ maxRps: 5, fetchImpl });
  const one = (method: string) => f("http://node", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });
  const batch = f("http://node", { method: "POST", body: JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "getTransaction" }))) });
  await Promise.all([...Array.from({ length: 10 }, () => one("getProgramAccounts")), batch]);
  assert.equal(log.reduce((s, x) => s + x.n, 0), 15);
  assert.ok(peak(log) <= 5, `peak ${peak(log)} requests in one second`);
});

test("a cached API read starts no second load while one runs, so queued reads do not pile up", async () => {
  let loads = 0;
  const read = cached(100, async () => { loads++; await new Promise((r) => setTimeout(r, 300)); return loads; });
  const t0 = Date.now(), answers: Promise<number>[] = [];
  while (Date.now() - t0 < 1_200) { answers.push(read()); await new Promise((r) => setTimeout(r, 20)); }
  await Promise.all(answers);
  assert.ok(loads <= 4, `${loads} loads for ${answers.length} requests`);
});
