// The deploy tool's checks report a broken answer as a failed check with its reason; they never crash. A release
// whose order book answers with an error must still fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "child_process";
import { DEFAULTS, describeAnswer, failedCritical, runChecks } from "../../deploy/ballmark-deploy.mjs";

// The checks call curl synchronously, so the test server runs in a child process.
const SERVER = `
const http = require("http");
const answers = {
  "/api/health": [200, { ok: true, guardian: { lastTickAt: new Date().toISOString() }, indexer: { lagSlots: 3 } }],
  "/api/state": [200, { phase: "OPEN", markPrice: "1000000", oracleAgeSlots: 10, deficitMode: false }],
  "/api/config": [200, { programs: { percolator: "P", limitMatcher: "L" }, market: { address: "M", id: 1 } }],
  "/api/book": [500, { error: "internal error" }],
  "/api/markets": [200, [{ address: "M" }]],
  "/api/history/mark": [200, {}],
  "/release.json": [200, { sha: "a".repeat(40), release: "20261207000000-aaaaaaaaaaaa" }],
};
const server = http.createServer((q, res) => {
  const path = q.url.split("?")[0], a = answers[path];
  if (path === "/" || path.startsWith("/markets/")) { res.writeHead(200, { "content-type": "text/html" }); return res.end('<div id="root"></div><script src="/assets/a.js"></script>'); }
  if (path === "/assets/a.js") { res.writeHead(200); return res.end("x"); }
  res.writeHead(a ? a[0] : 404, { "content-type": "application/json" }); res.end(JSON.stringify(a ? a[1] : { error: "not found" }));
}).listen(0, "127.0.0.1", () => console.log(server.address().port));`;

test("an error answer fails its check with the reason; nothing throws", async () => {
  const child = spawn(process.execPath, ["-e", SERVER], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const port = await new Promise<number>((resolve) => child.stdout!.once("data", (d) => resolve(Number(String(d).trim()))));
    const site = `http://127.0.0.1:${port}`;
    const checks = runChecks({ ...DEFAULTS, mmService: null }, { remote: site });
    const by = (n: string) => checks.find((c) => c.name === n)!;
    assert.equal(by("order book").ok, false);
    assert.match(by("order book").detail, /error: internal error/);
    assert.equal(by("mark history").ok, false);
    assert.match(by("mark history").detail, /unexpected answer \(object\)/);
    assert.equal(by("guardian health").ok, true);
    assert.equal(by("web route").ok, true);
    assert.deepEqual(failedCritical(checks).map((c) => c.name).sort(), ["mark history", "order book"]);
  } finally { child.kill(); }
});

test("describeAnswer names what came back", () => {
  assert.equal(describeAnswer(null), "no answer");
  assert.equal(describeAnswer({ error: "rate limit" }), "error: rate limit");
  assert.equal(describeAnswer([1]), "unexpected answer (list)");
  assert.equal(describeAnswer("x"), "unexpected answer (string)");
});
