// Keeper refreshes in groups: one transaction per group, a failed group retried one by one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inGroups } from "../../src/guardian/batch.ts";

class Expected extends Error {}
const run = async (items: number[], size: number, bad: Set<number>, other?: number) => {
  const sent: number[][] = [];
  const r = await inGroups(items, size, async (g) => {
    sent.push(g);
    if (other !== undefined && g.includes(other)) throw new Error("rpc down");
    if (g.some((x) => bad.has(x))) throw new Expected("107");
  }, (e) => e instanceof Expected);
  return { ...r, sent };
};

test("items are sent in groups of the given size, in order", async () => {
  const r = await run([1, 2, 3, 4, 5, 6, 7], 3, new Set());
  assert.deepEqual(r.sent, [[1, 2, 3], [4, 5, 6], [7]]);
  assert.deepEqual(r.done, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(r.failed, []);
});

test("a failed group is sent again one by one; only the failing item is reported", async () => {
  const r = await run([1, 2, 3, 4, 5], 3, new Set([2]));
  assert.deepEqual(r.sent, [[1, 2, 3], [1], [2], [3], [4, 5]]);
  assert.deepEqual(r.done, [1, 3, 4, 5]);
  assert.deepEqual(r.failed, [2]);
});

test("an unexpected error is thrown, not counted as a failed item", async () => {
  await assert.rejects(run([1, 2, 3], 2, new Set(), 3), /rpc down/);
});

test("a size below one sends one item per transaction", async () => {
  const r = await run([1, 2], 0, new Set());
  assert.deepEqual(r.sent, [[1], [2]]);
});
