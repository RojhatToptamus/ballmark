// No endpoint key in what the guardian logs or publishes (src/redact.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorText, redactUrls } from "../../src/redact.ts";

test("a URL keeps its scheme and host only", () => {
  assert.equal(redactUrls(`request to https://eth-sepolia.g.alchemy.com/v2/SECRETKEY123 failed`), "request to https://eth-sepolia.g.alchemy.com/… failed");
  assert.equal(redactUrls(`"requestUrl": "https://devnet.helius-rpc.com/?api-key=SECRET"`), `"requestUrl": "https://devnet.helius-rpc.com/…"`);
  assert.equal(redactUrls("wss://user:pass@node.example/ws/KEY"), "wss://node.example/…");
  assert.doesNotMatch(redactUrls("a https://h.example/x?k=SECRET and http://127.0.0.1:8899"), /SECRET/);
});

test("an ethers error becomes its short message and the endpoint's reason, without the key", () => {
  const e = Object.assign(new Error("server response 400 Bad Request (info={ \"requestUrl\": \"https://eth-sepolia.g.alchemy.com/v2/SECRETKEY\" })"), {
    shortMessage: "server response 400 Bad Request",
    info: { requestUrl: "https://eth-sepolia.g.alchemy.com/v2/SECRETKEY", responseBody: JSON.stringify({ error: { code: -32600, message: "you can make eth_getLogs requests with up to a 10 block range" } }) },
  });
  const t = errorText(e);
  assert.equal(t, "server response 400 Bad Request: you can make eth_getLogs requests with up to a 10 block range");
  assert.doesNotMatch(errorText(new Error("fetch https://x.example/v2/SECRETKEY")), /SECRETKEY/);
});
