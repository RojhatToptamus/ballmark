// The cluster comes from the node's genesis hash, not from the shape of the RPC URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clusterOf, GENESIS } from "../../src/config.ts";

test("cluster from the genesis hash", () => {
  const random = "7RbKvXwq5VbYaG3JqzP5rMtk1fFzS3Ttw5p8m4uE9cVd";
  assert.equal(clusterOf("http://127.0.0.1:8899", GENESIS.devnet), "devnet", "an SSH tunnel to devnet on 127.0.0.1 is devnet");
  assert.equal(clusterOf("http://127.0.0.1:8899", random), "localnet");
  assert.equal(clusterOf("http://localhost:8899", random), "localnet");
  assert.equal(clusterOf("http://localhost.example.com:8899", random), "custom", "only an exact loopback host name is local");
  assert.equal(clusterOf("https://rpc.example.com/?127.0.0.1", random), "custom");
  assert.equal(clusterOf("https://api.devnet.solana.com", null), null, "unknown without an answer");
  assert.throws(() => clusterOf("https://rpc.example.com", GENESIS.mainnet), /mainnet-beta/);
});
