// READ_RPC_URL: a second endpoint for the guardian's indexer and API reads (src/config.ts). It must serve the same
// cluster, and its API key appears in no message.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import { execFile } from "child_process";
import { promisify } from "util";
import { clusterOf, GENESIS, ROOT } from "../../src/config.ts";
import { redactUrls } from "../../src/redact.ts";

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
  const env = { PATH: process.env.PATH!, HOME: process.env.HOME!, SOLANA_CLUSTER: "devnet", SOLANA_RPC_URL: "http://127.0.0.1:9",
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
