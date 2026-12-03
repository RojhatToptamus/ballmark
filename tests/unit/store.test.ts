// The guardian's per-market store: paging, mark history with recorded kinds, idempotent inserts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../src/guardian/store.ts";
import type { Activity, MarketEvent } from "../../src/sdk/api-types.ts";

const deposit = (n: number): Activity => ({ id: `d${n}`, signature: `s${n}`, slot: n, blockTime: null, type: "deposit", amount: String(n), capitalAfter: String(n) });

test("lists page newest first, and a repeated insert is ignored", () => {
  const s = new Store(":memory:");
  for (let n = 1; n <= 5; n++) s.addActivity("alice", deposit(n));
  s.addActivity("alice", deposit(3));
  s.addActivity("bob", deposit(9));
  const p1 = s.activity("alice", { limit: 2 });
  assert.deepEqual(p1.items.map((a) => a.id), ["d5", "d4"]);
  const p2 = s.activity("alice", { limit: 2, before: p1.nextBefore! });
  assert.deepEqual(p2.items.map((a) => a.id), ["d3", "d2"]);
  const p3 = s.activity("alice", { limit: 2, before: p2.nextBefore! });
  assert.deepEqual(p3.items.map((a) => a.id), ["d1"]);
  assert.equal(p3.nextBefore, null);
  const e: MarketEvent = { id: "e1", at: "2026-12-03T00:00:00.000Z", slot: 7, signature: null, message: "m", type: "oi_cap_changed", maxOi: "1" };
  s.addEvent(e);
  s.addEvent(e);
  assert.deepEqual(s.events().items, [e]);
  // a row recorded later for an earlier slot is listed at its slot
  s.addEvent({ ...e, id: "e0", slot: 5 });
  s.addEvent({ ...e, id: "e2", slot: 9 });
  assert.deepEqual(s.events().items.map((x) => x.id), ["e2", "e1", "e0"]);
  assert.deepEqual(s.events({ limit: 1, before: s.events({ limit: 1 }).nextBefore! }).items.map((x) => x.id), ["e1"]);
});

test("mark history is oldest first, joins the recorded kind, and answers the mark in effect at a slot", () => {
  const s = new Store(":memory:");
  for (const [slot, price] of [[10, 5_000_000n], [20, 5_100_000n], [30, 5_200_000n]] as const) s.addMark({ signature: `m${slot}`, slot, blockTime: null, price });
  s.setOracleKind("m10", "opening");
  s.setOracleKind("m30", "carry");
  assert.deepEqual(s.marks().map((m) => [m.slot, m.kind]), [[10, "opening"], [20, "unknown"], [30, "carry"]]);
  assert.deepEqual(s.marks({ limit: 2 }).map((m) => m.slot), [20, 30], "without since: the latest points");
  assert.deepEqual(s.marks({ since: 10, limit: 1 }).map((m) => m.slot), [20], "with since: the first points after it");
  assert.equal(s.markAt(25), "5100000");
  assert.equal(s.markAt(5), null);
});

test("state and owners survive in the store; a failed atomic block leaves nothing", () => {
  const s = new Store(":memory:");
  s.setMeta("guardian", { opened: true });
  assert.deepEqual(s.meta("guardian"), { opened: true });
  s.setOwner("pf", "alice", "portfolio");
  assert.equal(s.ownerOf("pf", "portfolio"), "alice");
  assert.equal(s.ownerOf("pf", "book"), null);
  assert.throws(() => s.atomic(() => { s.markSeen("sig", 1); throw new Error("boom"); }));
  assert.equal(s.isSeen("sig"), false);
});
