// The typed API client: paths, query strings, the admin header, error bodies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiRequestError, createApiClient } from "../../src/sdk/api-client.ts";

function fakeFetch(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = async (input: RequestInfo | URL, init: RequestInit = {}) => { calls.push({ url: String(input), init }); return answer(String(input), init); };
  return { calls, f: f as typeof fetch };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

test("paths and query strings follow the API", async () => {
  const { calls, f } = fakeFetch(() => json({ items: [], nextBefore: null }));
  const api = createApiClient("http://127.0.0.1:8777/", f);
  await api.trades({ limit: 5, before: "120:7" });
  await api.activity("Owner111", {});
  await api.markHistory({ since: 10 });
  assert.deepEqual(calls.map((c) => c.url), [
    "http://127.0.0.1:8777/history/trades?limit=5&before=120%3A7",
    "http://127.0.0.1:8777/accounts/Owner111/activity",
    "http://127.0.0.1:8777/history/mark?since=10",
  ]);
});

test("admin decisions send the token and a JSON body", async () => {
  const { calls, f } = fakeFetch(() => json({ id: "c1", status: "UNDER_REVIEW" }));
  await createApiClient("http://x", f).decide("c1", "review", "secret", { note: "checking" });
  assert.equal(calls[0].url, "http://x/fixings/c1/review");
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>)["x-admin-token"], "secret");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { note: "checking" });
});

test("a faucet cooldown becomes an ApiRequestError with the wait", async () => {
  const { f } = fakeFetch(() => json({ error: "test faucet limit reached; try again in 120 s", retryAfterSeconds: 120 }, 429));
  await assert.rejects(createApiClient("http://x", f).faucet("Owner111"), (e: unknown) =>
    e instanceof ApiRequestError && e.status === 429 && e.retryAfterSeconds === 120 && /try again/.test(e.message));
});

test("a document download returns the bytes and the recorded hash", async () => {
  const { f } = fakeFetch(() => new Response("disclosure", { status: 200, headers: { "content-type": "text/plain", "x-sha256": "abc" } }));
  const doc = await createApiClient("http://x", f).fixingDocument("c1");
  assert.equal(new TextDecoder().decode(doc.bytes), "disclosure");
  assert.equal(doc.sha256, "abc");
  assert.equal(doc.contentType, "text/plain");
});
