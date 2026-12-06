// The deploy tool's pure parts: release names, arguments, pruning, the market maker's expected quotes, check results.
// The switching itself runs on the server and is tested there (deploy/README.md, "Tests").
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXIT, Failure, crashLooping, failedCritical, parseServices, mmOrders, mmShouldQuote, parseArgs, pruneList, releaseIdOf } from "../../deploy/ballmark-deploy.mjs";

test("a release file name carries its id: UTC time and 12 hex digits of the commit", () => {
  assert.equal(releaseIdOf("ballmark-20261205150000-0123456789ab.tgz"), "20261205150000-0123456789ab");
  for (const bad of ["ballmark-2026120515000-0123456789ab.tgz", "ballmark-20261205150000-0123456789AB.tgz", "../ballmark-20261205150000-0123456789ab.tgz", "ballmark-20261205150000-0123456789ab.tgz;rm", "x.tgz"])
    assert.equal(releaseIdOf(bad), null, bad);
});

test("arguments are checked before anything runs", () => {
  assert.deepEqual(parseArgs(["activate", "--wait-minutes", "45"]).waitMinutes, 45);
  assert.equal(parseArgs(["--force"]).force, true);
  assert.throws(() => parseArgs(["--wait-minutes", "-1"]), Failure);
  assert.throws(() => parseArgs(["--wait-minutes", "abc"]), Failure);
  assert.throws(() => parseArgs(["--remote", "http://example.org"]), Failure);
  assert.throws(() => parseArgs(["--remote", "https://example.org/x"]), Failure);
  assert.throws(() => parseArgs(["--expect-sha", "abc"]), Failure);
  assert.throws(() => parseArgs(["--unknown"]), Failure);
  assert.equal(parseArgs(["--reason", "x".repeat(1000)]).reason!.length, 300);
});

test("pruning keeps the newest entries and every protected one", () => {
  const ids = ["20261201000000-aaaaaaaaaaaa", "20261202000000-bbbbbbbbbbbb", "20261203000000-cccccccccccc", "20261204000000-dddddddddddd", "20261205000000-eeeeeeeeeeee"];
  assert.deepEqual(pruneList(ids, 2, new Set()), [ids[2], ids[1], ids[0]]);
  assert.deepEqual(pruneList(ids, 2, new Set([ids[0]])), [ids[2], ids[1]], "a protected old release stays");
  assert.deepEqual(pruneList(ids, 10, new Set()), []);
});

test("the market maker is expected to quote only on an open market with a fresh oracle and no transfer on its way", () => {
  const cfg = { maxOracleAgeSlots: 600 };
  assert.equal(mmShouldQuote({ phase: "OPEN", activeClaimId: null, oracleAgeSlots: 10 }, cfg), true);
  assert.equal(mmShouldQuote({ phase: "PRE_OPENING", activeClaimId: null, oracleAgeSlots: 10 }, cfg), false);
  assert.equal(mmShouldQuote({ phase: "OPEN", activeClaimId: "c1", oracleAgeSlots: 10 }, cfg), false);
  assert.equal(mmShouldQuote({ phase: "OPEN", activeClaimId: null, oracleAgeSlots: 700 }, cfg), false);
  assert.equal(mmShouldQuote(null, cfg), false);
  const book = { orders: [{ owner: "mm", side: "bid" as const }, { owner: "mm", side: "ask" as const }, { owner: "x", side: "ask" as const }] };
  assert.deepEqual(mmOrders(book, "mm"), { bids: 1, asks: 1 });
  assert.deepEqual(mmOrders(null, "mm"), { bids: 0, asks: 0 });
});

test("only failed critical checks count; the exit codes are distinct", () => {
  const checks = [{ name: "a", ok: true, critical: true, detail: "" }, { name: "b", ok: false, critical: false, detail: "" }, { name: "c", ok: false, critical: true, detail: "" }];
  assert.deepEqual(failedCritical(checks).map((c) => c.name), ["c"]);
  assert.equal(new Set(Object.values(EXIT)).size, Object.keys(EXIT).length);
});

test("a guardian that systemd restarted twice during the wait counts as failed at once", () => {
  assert.equal(crashLooping(3, 3), false);
  assert.equal(crashLooping(3, 4), false);
  assert.equal(crashLooping(3, 5), true);
  assert.equal(crashLooping(0, 1, 1), true);
});

test("a release's service list accepts unit names and loopback health URLs only", () => {
  assert.deepEqual(parseServices([{ unit: "ballmark-guardian" }, { unit: "ballmark-agents", health: "http://127.0.0.1:8789/health" }]),
    [{ unit: "ballmark-guardian", health: null }, { unit: "ballmark-agents", health: "http://127.0.0.1:8789/health" }]);
  for (const bad of [{ unit: "../x" }, { unit: "Ballmark" }, { unit: "a;b" }, { unit: "ballmark-agents", health: "http://example.org/health" },
    { unit: "ballmark-agents", health: "https://127.0.0.1:8789/health" }, { unit: "ballmark-agents", health: "http://127.0.0.1:8789/health?x=$(id)" }])
    assert.throws(() => parseServices([bad]), Failure, JSON.stringify(bad));
});
