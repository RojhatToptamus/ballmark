// The disclosure file operator-accounts.json, the persistence format, and the control API (no network: the
// supervisor is loaded but runs no round).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { ApiClient } from "../../src/sdk/api-client.ts";
import type { PublicConfig } from "../../src/sdk/api-types.ts";
import { chainConfig } from "../../src/sdk/config.ts";
import { controlHandler } from "../src/control-api.ts";
import { marketRoster, operatorAccounts } from "../src/roster.ts";
import { fromJson, loadOrCreateKeypair, toJson, writeDisclosure } from "../src/store.ts";
import { healthOf, Supervisor, type HealthAgent } from "../src/supervisor.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ballmark-agents-"));
const roster = () => marketRoster("t", () => Keypair.generate());

test("operator-accounts.json: version 1, one entry per agent, mode 644, rewritten only on change", () => {
  const dir = tmp(), defs = roster();
  assert.equal(writeDisclosure(dir, operatorAccounts(defs)), true);
  const file = path.join(dir, "agents", "operator-accounts.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(j), ["version", "accounts"]);
  assert.equal(j.version, 1);
  assert.deepEqual(j.accounts.map((a: { wallet: string; label: string; role: string }) => [a.wallet, a.label, a.role]),
    defs.map((d, i) => [d.keypair.publicKey.toBase58(), ["Test maker A", "Test maker B", "Test bot 1", "Test bot 2"][i], i < 2 ? "market-maker" : "activity-bot"]));
  for (const a of j.accounts) {
    assert.deepEqual(Object.keys(a), ["wallet", "label", "role", "purpose"]);
    assert.match(a.purpose, /^[A-Z][^.]*[.;][^]*\.$/, "a sentence");
    assert.match(a.purpose, /no special rights/);
  }
  assert.equal(writeDisclosure(dir, operatorAccounts(defs)), false, "same set: not rewritten");
  assert.equal(writeDisclosure(dir, operatorAccounts(defs.slice(0, 2))), true, "the set changed");
});

test("keypairs are created mode 600 and loaded again; persisted bigints survive a round trip", () => {
  const file = path.join(tmp(), "keys", "t-bot-1.json");
  const a = loadOrCreateKeypair(file, "test key");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(loadOrCreateKeypair(file, "test key").publicKey.equals(a.publicKey));
  fs.chmodSync(file, 0o644);
  assert.throws(() => loadOrCreateKeypair(file, "test key"), /can be read by other users/);
  const v = { ledger: -150_500_000n, at: 5, nested: [{ x: 0n }], s: "text" };
  assert.deepEqual(fromJson(toJson(v)), v);
});

const pub: PublicConfig = {
  cluster: "localnet", rpcUrl: "http://127.0.0.1:1", programs: { percolator: Keypair.generate().publicKey.toBase58(), limitMatcher: Keypair.generate().publicKey.toBase58() },
  dex: Keypair.generate().publicKey.toBase58(), mint: Keypair.generate().publicKey.toBase58(), mintDecimals: 6, vault: Keypair.generate().publicKey.toBase58(),
  market: { slug: "1", address: Keypair.generate().publicKey.toBase58(), id: "1", oracleAuthority: PublicKey.default.toBase58(), player: { name: "Test", club: null, position: null, fictional: true },
    params: { imBps: 10_000, mmBps: 2_000, minMm: "1000000", tradeFeeBps: 20, liqFeeBps: 100, maxMoveBps: 300, impactFeeBps: 10_000, maxStalenessSlots: 9_000, exitWindowSlots: 750, premiumDecaySlots: 4_800 } },
  oiCapUsdc: "25000000000", faucet: { enabled: true, usdc: "10000000000", solLamports: "0", cooldownSeconds: 3_600 },
};

async function withApi(fn: (call: (method: string, p: string, body?: unknown) => Promise<{ status: number; body: any }>, sup: Supervisor, data: string) => Promise<void>) {
  const data = tmp();
  const sup = new Supervisor({ conn: new Connection(pub.rpcUrl), api: {} as ApiClient, cfg: chainConfig(pub), pub, market: "1", data, roundMs: 10_000, log: () => {} });
  await sup.load(roster());
  const server = http.createServer(controlHandler(() => [sup], { startedAt: sup.startedAt, botIds: ["t-bot-1", "t-bot-2"] }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try { await fn(call, sup, data); } finally { server.close(); }
}

test("control API: list, health, pause, resume, stop, pause-all, config with bounds", async () => {
  await withApi(async (call, _sup, data) => {
    const list = await call("GET", "/");
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.agents.map((a: { id: string }) => a.id), ["t-maker-a", "t-maker-b", "t-bot-1", "t-bot-2"]);
    assert.equal(list.body.updatedAt, null);
    const a0 = list.body.agents[0];
    assert.equal(a0.equity, null, "nothing read from chain yet: no number");
    assert.equal(a0.state, "running");
    assert.deepEqual(list.body.agents.slice(2).map((a: { state: string; operator: string }) => [a.state, a.operator]), [["paused", "paused"], ["paused", "paused"]],
      "the bots start paused until the operator resumes them");
    assert.match(a0.pnlBasis, /00:00 UTC/);

    const h = await call("GET", "/health");
    assert.equal(h.status, 200);
    assert.deepEqual(Object.keys(h.body).slice(0, 4), ["ok", "problems", "marketMaker", "activity"]);
    assert.equal(h.body.ok, true, "before the first round");
    assert.deepEqual(h.body.marketMaker, { quoting: false, expected: false, reason: "starting" });
    assert.deepEqual(h.body.activity.map((x: { id: string }) => x.id), ["t-bot-1", "t-bot-2"]);

    assert.deepEqual((await call("POST", "/t-bot-1/pause")).body, { id: "t-bot-1", operator: "paused" });
    assert.deepEqual((await call("POST", "/t-bot-1/stop")).body, { id: "t-bot-1", operator: "stopped" });
    assert.deepEqual((await call("POST", "/t-bot-1/resume")).body, { id: "t-bot-1", operator: "active" });
    assert.equal((await call("POST", "/nobody/pause")).status, 404);
    assert.equal((await call("POST", "/t-bot-1/constructor")).status, 404);
    const all = await call("POST", "/pause-all");
    assert.deepEqual(all.body.paused, ["t-maker-a", "t-maker-b", "t-bot-1", "t-bot-2"]);
    const state = fromJson(fs.readFileSync(path.join(data, "agents", "state.json"), "utf8")) as { agents: Record<string, { memory: { operator: string } }> };
    assert.equal(state.agents["t-bot-2"].memory.operator, "paused", "persisted");

    const ok = await call("PATCH", "/t-maker-a/config", { spreadBps: 150, levels: 3 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.config.spreadBps, 150);
    const stored = JSON.parse(fs.readFileSync(path.join(data, "agents", "config.json"), "utf8"));
    assert.equal(stored["t-maker-a"].levels, 3, "persisted");
    const bad = await call("PATCH", "/t-maker-a/config", { spreadBps: 301 });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /spreadBps must be between 50 and 300/);
    assert.equal((await call("PATCH", "/t-bot-1/config", { maxUsdc: 5 })).status, 400);
    assert.equal((await call("PATCH", "/t-bot-1/config", "{not json")).status, 400);
    assert.equal((await call("GET", "/agents")).status, 404, "no /agents prefix: the proxy strips it");
  });
});

test("before the supervisor exists the control API answers health from memory, and refuses commands", async () => {
  const server = http.createServer(controlHandler(() => [], { startedAt: Date.now(), botIds: ["t-bot-1", "t-bot-2"] }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const t = Date.now(), h = await (await fetch(`${base}/health`)).json();
    assert.ok(Date.now() - t < 2_000);
    assert.equal(h.ok, true);
    assert.deepEqual(h.marketMaker, { quoting: false, expected: false, reason: "starting" });
    assert.deepEqual(h.activity, [{ id: "t-bot-1", active: false, expected: false, reason: "starting" }, { id: "t-bot-2", active: false, expected: false, reason: "starting" }]);
    assert.deepEqual(await (await fetch(`${base}/`)).json(), { agents: [], updatedAt: null });
    assert.equal((await fetch(`${base}/t-bot-1/resume`, { method: "POST" })).status, 503);
  } finally { server.close(); }
});

test("health: error loop, low SOL, and the maker expected but not quoting for more than 60 s after the first 60 s", () => {
  const t0 = Date.parse("2026-12-06T12:00:00.000Z");
  const shared = { guardian: { phase: "OPEN" as const, activeClaim: false }, feedActive: false, book: [] };
  const agent = (over: Partial<HealthAgent> = {}): HealthAgent => ({ id: "market-maker", kind: "market-maker", operator: "active", state: "running", blockedReason: null,
    failedRounds: 0, lamports: 50_000_000n, oracleAgeSlots: 10n, quoting: true, ...over });
  const bot = (over: Partial<HealthAgent> = {}) => agent({ id: "activity-1", kind: "activity-bot", quoting: false, ...over });
  const h = (over: Partial<Parameters<typeof healthOf>[0]> = {}) =>
    healthOf({ now: t0 + 600_000, startedAt: t0, lastRoundAt: t0 + 595_000, roundMs: 10_000, shared, makerNotQuotingSince: null, agents: [agent(), bot()], ...over });

  assert.deepEqual(h({ lastRoundAt: null }).marketMaker, { quoting: false, expected: false, reason: "starting" }, "before the first round");
  assert.equal(h({ lastRoundAt: null, agents: [agent({ failedRounds: 9 })] }).ok, true);
  // a paused bot with no SOL does not make health fail
  const pausedPoor = h({ agents: [agent(), bot({ operator: "paused", state: "paused", lamports: 0n })] });
  assert.equal(pausedPoor.ok, true);
  assert.equal(h({ agents: [agent(), bot({ lamports: 0n })] }).ok, false, "an active one does");
  const fine = h();
  assert.equal(fine.ok, true);
  assert.deepEqual(fine.marketMaker, { quoting: true, expected: true, reason: "the maker is quoting" });
  assert.deepEqual(fine.activity, [{ id: "activity-1", active: true, expected: true, reason: "the bot is running" }]);

  assert.match(h({ agents: [agent(), bot({ failedRounds: 5 })] }).problems.join(), /activity-1: 5 failed rounds/);
  assert.match(h({ agents: [agent({ lamports: 4_999_999n }), bot()] }).problems.join(), /market-maker: SOL below 0.005/);

  const idle = [agent({ quoting: false }), bot()];
  assert.equal(h({ agents: idle, makerNotQuotingSince: t0 + 550_000 }).ok, true, "50 s: not yet");
  const late = h({ agents: idle, makerNotQuotingSince: t0 + 530_000 });
  assert.equal(late.ok, false);
  assert.match(late.problems[0], /expected to quote but not quoting for 70 s/);
  assert.equal(h({ agents: idle, makerNotQuotingSince: t0, now: t0 + 59_000, lastRoundAt: t0 + 55_000 }).ok, true, "the first 60 s after start do not count");

  const pre = h({ agents: idle, makerNotQuotingSince: null, shared: { ...shared, guardian: { phase: "PRE_OPENING", activeClaim: false } } });
  assert.equal(pre.ok, true);
  assert.deepEqual(pre.marketMaker, { quoting: false, expected: false, reason: "the market phase is PRE_OPENING" });
  assert.equal(h({ shared: { ...shared, feedActive: true } }).marketMaker.expected, false);
  assert.equal(h({ shared: { ...shared, guardian: { phase: "OPEN", activeClaim: true } } }).activity[0].expected, false);
  assert.equal(h({ agents: [agent({ oracleAgeSlots: 601n }), bot()] }).marketMaker.expected, false);
  const paused = h({ agents: [agent(), bot({ operator: "paused", state: "paused" })] }).activity[0];
  assert.deepEqual(paused, { id: "activity-1", active: false, expected: false, reason: "the operator paused the agent" });
  const blocked = h({ agents: [agent(), bot({ state: "blocked", blockedReason: "SOL below 0.005" })] }).activity[0];
  assert.deepEqual(blocked, { id: "activity-1", active: false, expected: true, reason: "the bot is blocked: SOL below 0.005" });
  assert.match(h({ lastRoundAt: t0 + 400_000 }).problems.join(), /no round for 200 s/);
});

test("health: an unfunded agent fails health only when it is expected to act; an idle one waits for funding", () => {
  const t0 = Date.parse("2026-12-06T12:00:00.000Z");
  const shared = (phase: "PRE_OPENING" | "OPEN") => ({ guardian: { phase, activeClaim: false }, feedActive: false, book: [] });
  const maker = (id: string, lamports: bigint): HealthAgent => ({ id, kind: "market-maker", operator: "active", state: "running", blockedReason: null,
    failedRounds: 0, lamports, oracleAgeSlots: 10n, quoting: false });
  const agents = [maker("m-maker-a", 50_000_000n), maker("m-maker-b", 0n)];
  const h = (phase: "PRE_OPENING" | "OPEN") =>
    healthOf({ now: t0 + 600_000, startedAt: t0, lastRoundAt: t0 + 595_000, roundMs: 10_000, shared: shared(phase), makerNotQuotingSince: null, agents });

  const pre = h("PRE_OPENING");
  assert.equal(pre.ok, true, pre.problems.join());
  assert.equal(pre.marketMaker.reason, "the market phase is PRE_OPENING; m-maker-b waiting for funding (SOL below 0.005)");
  const open = h("OPEN");
  assert.equal(open.ok, false);
  assert.deepEqual(open.problems, ["m-maker-b: SOL below 0.005"]);
  assert.doesNotMatch(open.marketMaker.reason, /waiting for funding/);
});

test("a market's roster: two makers and two bots, ids prefixed with the slug, makers running and bots paused", async () => {
  const { marketRoster } = await import("../src/roster.ts");
  const defs = marketRoster("brindlemoor", () => Keypair.generate());
  assert.deepEqual(defs.map((d) => [d.id, d.label, d.kind]), [
    ["brindlemoor-maker-a", "Test maker A", "market-maker"], ["brindlemoor-maker-b", "Test maker B", "market-maker"],
    ["brindlemoor-bot-1", "Test bot 1", "activity-bot"], ["brindlemoor-bot-2", "Test bot 2", "activity-bot"],
  ]);
  assert.deepEqual(defs.map((d) => d.initialMemory().operator), ["active", "active", "paused", "paused"]);
});

test("several markets' supervisors share the state and config files without losing each other's agents", async () => {
  const { marketRoster } = await import("../src/roster.ts");
  const data = tmp(), mk = (market: string) => new Supervisor({ conn: new Connection(pub.rpcUrl), api: {} as ApiClient, cfg: chainConfig(pub), pub, market, data, roundMs: 10_000, log: () => {} });
  const a = mk("alpha"), b = mk("beta");
  await a.load(marketRoster("alpha", () => Keypair.generate()));
  await b.load(marketRoster("beta", () => Keypair.generate()));
  a.setOperator("alpha-bot-1", "active");
  b.patchConfig("beta-maker-b", { spreadBps: 90 });
  const state = fromJson(fs.readFileSync(path.join(data, "agents", "state.json"), "utf8")) as { agents: Record<string, { memory: { operator: string } }> };
  const config = JSON.parse(fs.readFileSync(path.join(data, "agents", "config.json"), "utf8"));
  assert.equal(Object.keys(state.agents).length, 8);
  assert.equal(state.agents["alpha-bot-1"].memory.operator, "active");
  assert.equal(config["beta-maker-b"].spreadBps, 90);
  assert.equal(config["alpha-maker-a"].spreadBps, 50);
  assert.deepEqual(a.views().map((v) => v.market), ["alpha", "alpha", "alpha", "alpha"]);
});

test("health of several markets: every problem, and the maker quotes when one market's maker quotes", async () => {
  const { mergeHealth } = await import("../src/supervisor.ts");
  const at = (s: string) => new Date(Date.parse("2026-12-06T12:00:00Z") + Number(s) * 1000).toISOString();
  const h = (market: string, ok: boolean, quoting: boolean, expected: boolean, round: string, reason: string) => ({ market, health: { ok, problems: ok ? [] : ["x: SOL below 0.005"],
    marketMaker: { quoting, expected, reason }, activity: [{ id: `bot-${round}`, active: false, expected: false, reason: "paused" }], startedAt: at("0"), lastRoundAt: at(round) } });
  const m = mergeHealth([h("alpha", true, true, true, "20", "the maker is quoting"), h("beta", false, false, false, "10", "the market phase is PRE_OPENING")]);
  assert.deepEqual([m.ok, m.problems, m.marketMaker.quoting, m.marketMaker.expected, m.activity.length, m.lastRoundAt], [false, ["x: SOL below 0.005"], true, true, 2, at("10")]);
  assert.equal(m.marketMaker.reason, "alpha: the maker is quoting; beta: the market phase is PRE_OPENING", "each part names its market");
  assert.equal(mergeHealth([h("alpha", true, true, true, "20", "the maker is quoting")]).marketMaker.reason, "the maker is quoting", "one market: no prefix");
});
