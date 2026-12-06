// Configuration bounds: every field is checked, min/max pairs as a whole, unknown fields refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPatch, BOT_BOUNDS, BOT_DEFAULTS, ConfigError, loadConfig, MAKER_BOUNDS, MAKER_DEFAULTS, validate } from "../src/config.ts";

const maker = (p: unknown) => applyPatch(MAKER_DEFAULTS, p, MAKER_BOUNDS);
const bot = (p: unknown) => applyPatch(BOT_DEFAULTS, p, BOT_BOUNDS);
const refused = (f: () => unknown, re: RegExp) => assert.throws(f, (e: unknown) => e instanceof ConfigError && re.test(e.message));

test("the defaults are inside the bounds", () => {
  assert.doesNotThrow(() => validate(MAKER_DEFAULTS, MAKER_BOUNDS));
  assert.doesNotThrow(() => validate(BOT_DEFAULTS, BOT_BOUNDS));
  assert.deepEqual([MAKER_DEFAULTS.spreadBps, MAKER_DEFAULTS.levels, MAKER_DEFAULTS.levelStepBps, MAKER_DEFAULTS.levelNotionalUsdc, MAKER_DEFAULTS.inventoryCapUsdc, MAKER_DEFAULTS.dailyLossUsdc, MAKER_DEFAULTS.requoteBps, MAKER_DEFAULTS.resizeBps],
    [100, 4, 50, 500, 8_000, 5_000, 25, 500]);
});

test("maker bounds", () => {
  for (const [k, lo, hi] of [["spreadBps", 50, 300], ["levels", 1, 4], ["levelStepBps", 10, 200], ["levelNotionalUsdc", 50, 2_000], ["inventoryCapUsdc", 500, 20_000], ["dailyLossUsdc", 100, 20_000]] as const) {
    assert.equal(maker({ [k]: lo })[k], lo);
    assert.equal(maker({ [k]: hi })[k], hi);
    refused(() => maker({ [k]: lo - 1 }), new RegExp(`${k} must be between ${lo} and ${hi}`));
    refused(() => maker({ [k]: hi + 1 }), new RegExp(k));
  }
});

test("bot bounds, with each maximum at least its minimum", () => {
  assert.deepEqual(bot({ minGapMin: 2, maxGapMin: 2 }), { ...BOT_DEFAULTS, minGapMin: 2, maxGapMin: 2 });
  refused(() => bot({ minGapMin: 1 }), /minGapMin must be between 2 and 60/);
  refused(() => bot({ minGapMin: 61 }), /minGapMin/);
  refused(() => bot({ maxGapMin: 241 }), /maxGapMin/);
  refused(() => bot({ minGapMin: 30, maxGapMin: 20 }), /maxGapMin must be between 30 \(minGapMin\) and 240/);
  refused(() => bot({ minGapMin: 25 }), /maxGapMin/, ); // default maxGapMin 20 is now below it
  refused(() => bot({ holdMin: 4 }), /holdMin must be between 5 and 600/);
  refused(() => bot({ holdMax: 601 }), /holdMax/);
  refused(() => bot({ holdMin: 60, holdMax: 59 }), /holdMax/);
  assert.equal(bot({ holdMin: 5, holdMax: 600 }).holdMax, 600);
  refused(() => bot({ minUsdc: 9 }), /minUsdc must be between 10 and 1000/);
  refused(() => bot({ minUsdc: 1_001, maxUsdc: 2_000 }), /minUsdc/);
  refused(() => bot({ maxUsdc: 2_001 }), /maxUsdc/);
  refused(() => bot({ minUsdc: 600, maxUsdc: 500 }), /maxUsdc must be between 600 \(minUsdc\)/);
  assert.equal(bot({ minUsdc: 1_000, maxUsdc: 2_000 }).maxUsdc, 2_000);
});

test("unknown fields, fractions, strings and non-objects are refused", () => {
  refused(() => maker({ spread: 100 }), /unknown field "spread"/);
  refused(() => maker({ spreadBps: 100.5 }), /whole number/);
  refused(() => maker({ spreadBps: "100" }), /whole number/);
  refused(() => maker([1]), /JSON object/);
  refused(() => maker(null), /JSON object/);
  refused(() => maker({ __proto__: { spreadBps: 1 }, constructor: 1 }), /unknown field "constructor"/);
  assert.deepEqual(maker({}), MAKER_DEFAULTS);
});

test("a stored config out of bounds falls back to the defaults", () => {
  assert.deepEqual(loadConfig({ spreadBps: 10 }, MAKER_DEFAULTS, MAKER_BOUNDS), MAKER_DEFAULTS);
  assert.equal(loadConfig({ spreadBps: 120 }, MAKER_DEFAULTS, MAKER_BOUNDS).spreadBps, 120);
});
