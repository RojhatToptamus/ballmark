// The round loop of one market's agents: every AGENTS_ROUND_MS it reads what they share (guardian GET /state, the
// market's feed account, and GET /book while a bot is active, at most every BOOK_READ_MS), then for each agent its own
// snapshot (one getMultipleAccountsInfo: market, wallet, token account, portfolio, book), calls its pure decide(), lets
// the executor send the actions, and records transitions, actions and errors. State is persisted after every round and
// every operator command.
import path from "path";
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { derivedAccounts } from "../../src/sdk/accounts.ts";
import type { ApiClient } from "../../src/sdk/api-client.ts";
import type { PublicConfig, MarketPhase } from "../../src/sdk/api-types.ts";
import type { AgentLogEntry, AgentView } from "../../src/sdk/agents-api.ts";
import type { ChainConfig } from "../../src/sdk/config.ts";
import { orderFromWire, type RestingOrder } from "../../src/sdk/book.ts";
import { createTradingAccountIxs } from "../../src/sdk/instructions.ts";
import { readUserSnapshot, type UserSnapshot } from "../../src/sdk/reads.ts";
import { parseFeed } from "../../src/oracle/programs.ts";
import { errorText } from "../../src/redact.ts";
import { applyPatch, type AgentConfig } from "./config.ts";
import { Executor, type ActionResult } from "./executor.ts";
import { afterAction, describe, MIN_SOL_LAMPORTS, notExpectedReason, signedPosition, valueOf, type Decision, type Memory, type Operator, type Snapshot } from "./state.ts";
import { agentsDir, readJson, writeJson } from "./store.ts";

export type AgentKind = "market-maker" | "activity-bot";
export type LogEntry = AgentLogEntry;
/** What the supervisor keeps per agent besides the decide() memory. */
export interface AgentLog { lastActions: LogEntry[]; lastErrors: LogEntry[]; transitions: LogEntry[]; failedRounds: number }
const KEEP = 20;
/** The shortest interval between two reads of the guardian's GET /book. */
export const BOOK_READ_MS = 30_000;
const push = (list: LogEntry[], e: LogEntry) => [e, ...list].slice(0, KEEP);

export interface AgentDef<C extends AgentConfig = AgentConfig, S = unknown> {
  id: string; kind: AgentKind; label: string; purpose: string; keypair: Keypair;
  defaults: C; bounds: Parameters<typeof applyPatch<C>>[2];
  decide: (s: Snapshot, c: C, m: Memory<S>) => Decision<S>;
  initialMemory: () => Memory<S>;
}

interface Runtime {
  def: AgentDef<AgentConfig, unknown>;
  config: AgentConfig;
  memory: Memory<unknown>;
  log: AgentLog;
  executor: Executor;
  accounts: { portfolio: PublicKey; book: PublicKey };
  /** null: check on the next round. */
  accountsReady: boolean | null;
  last: { snapshot: UserSnapshot; quoting: boolean } | null;
  /** The last note of decide(), logged once per change. */
  lastNote: string | null;
}

export interface Shared { guardian: { phase: MarketPhase; activeClaim: boolean } | null; feedActive: boolean | null; book: RestingOrder[] }

export class Supervisor {
  private agents: Runtime[] = [];
  private shared: Shared | null = null;
  lastRoundAt: number | null = null;
  readonly startedAt: number;
  /** Since when the maker has been expected to quote without quoting; null while it quotes or is not expected. */
  private makerNotQuotingSince: number | null = null;
  private running = false;
  private wake: (() => void) | null = null;
  private stateFile: string; private configFile: string;

  /** `market`: the market's slug (GET /markets). Every market's supervisor shares the files of BALLMARK_DATA/agents/. */
  constructor(private o: { conn: Connection; api: ApiClient; cfg: ChainConfig; pub: PublicConfig; market: string; data: string; roundMs: number; log?: (s: string) => void; startedAt?: number }) {
    this.startedAt = o.startedAt ?? Date.now();
    this.stateFile = path.join(agentsDir(o.data), "state.json");
    this.configFile = path.join(agentsDir(o.data), "config.json");
  }
  /** The market's slug. */
  get market() { return this.o.market; }
  private say(s: string) { (this.o.log ?? console.log)(`${new Date().toISOString()} [agents] ${s}`); }

  /** Adds the agents with their stored config and state. */
  async load(defs: AgentDef<any, any>[]) {
    const configs = (readJson(this.configFile) ?? {}) as Record<string, unknown>;
    const state = (readJson(this.stateFile) ?? {}) as { agents?: Record<string, { memory?: Memory<unknown>; log?: AgentLog }> };
    for (const def of defs as AgentDef<AgentConfig, unknown>[]) {
      let config = def.defaults;
      try { config = applyPatch(def.defaults, configs[def.id] ?? {}, def.bounds); } catch (e) { this.say(`${def.id}: stored config ignored (${(e as Error).message}); defaults apply`); }
      const saved = state.agents?.[def.id];
      // a restart asks the faucet again once (it answers with its cooldown if too early)
      const memory = saved?.memory ? { ...def.initialMemory(), ...saved.memory, startFaucetDone: false } : def.initialMemory();
      const accounts = await derivedAccounts(this.o.cfg, def.keypair.publicKey);
      this.agents.push({ def, config, memory, accounts, accountsReady: null, last: null, lastNote: null,
        log: saved?.log ?? { lastActions: [], lastErrors: [], transitions: [], failedRounds: 0 },
        executor: new Executor(this.o.conn, def.keypair, this.o.cfg, accounts, this.o.api) });
    }
    this.persist();
  }

  /** Writes this supervisor's agents into the shared files and keeps the other markets' entries. */
  persist() {
    const state = (readJson(this.stateFile) ?? {}) as { agents?: Record<string, unknown> }, configs = (readJson(this.configFile) ?? {}) as Record<string, unknown>;
    writeJson(this.stateFile, { version: 1, agents: { ...state.agents, ...Object.fromEntries(this.agents.map((r) => [r.def.id, { memory: r.memory, log: r.log }])) } });
    writeJson(this.configFile, { ...configs, ...Object.fromEntries(this.agents.map((r) => [r.def.id, r.config])) });
  }

  private bookReadAt = 0;
  private async readShared(): Promise<Shared> {
    const feed = this.o.pub.oracle?.feed;
    // Only the bots take resting orders, and the guardian reads the book with getProgramAccounts: read it while a bot
    // is active, at most every BOOK_READ_MS. A bot that takes an order that has gone meanwhile fails and tries again.
    const bots = this.agents.some((r) => r.def.kind === "activity-bot" && r.memory.operator !== "paused");
    const readBook = bots && Date.now() - this.bookReadAt >= BOOK_READ_MS;
    if (readBook) this.bookReadAt = Date.now();
    const [st, book, feedActive] = await Promise.all([
      this.o.api.state().then((s) => ({ phase: s.phase, activeClaim: s.activeClaimId !== null })).catch(() => null),
      readBook ? this.o.api.book().then((b) => b.orders.map(orderFromWire)).catch(() => [] as RestingOrder[]) : Promise.resolve(bots ? this.shared?.book ?? [] : []),
      feed ? this.o.conn.getAccountInfo(new PublicKey(feed), "confirmed").then((a) => (a ? parseFeed(a.data).active : null)).catch(() => null) : Promise.resolve(false),
    ]);
    return { guardian: st, book, feedActive };
  }

  private async step(r: Runtime, sh: Shared) {
    const id = r.def.id, at = () => new Date().toISOString();
    try {
      if (r.accountsReady !== true) r.accountsReady = (await createTradingAccountIxs(this.o.conn, this.o.cfg, r.def.keypair.publicKey)).ixs.length === 0;
      const u = await readUserSnapshot(this.o.conn, this.o.cfg, r.def.keypair.publicKey, r.accounts);
      const orders = u.orders.filter((o) => o.marketId === this.o.cfg.marketId);
      const s: Snapshot = { now: Date.now(), wallet: r.def.keypair.publicKey, market: u.market, portfolio: u.portfolio, accountsReady: r.accountsReady,
        orders, walletUsdc: u.usdc, lamports: u.lamports, guardian: sh.guardian, feedActive: sh.feedActive, book: sh.book, faucetEnabled: this.o.pub.faucet.enabled };
      const d = r.def.decide(s, r.config, r.memory);
      if (d.memory.state !== r.memory.state || d.memory.blockedReason !== r.memory.blockedReason) {
        const what = `${r.memory.state} → ${d.memory.state}${d.memory.blockedReason ? ` (${d.memory.blockedReason})` : ""}`;
        r.log = { ...r.log, transitions: push(r.log.transitions, { at: at(), what }) };
        this.say(`${id}: ${what}`);
      }
      r.memory = d.memory;
      const note = d.notes?.join("; ") ?? null;
      if (note && note !== r.lastNote) this.say(`${id}: ${note}`);
      r.lastNote = note;
      const results: ActionResult[] = await r.executor.run(d.actions);
      for (const x of results) {
        r.memory = afterAction(r.memory, x.action, x.ok, Date.now(), { cooldownSeconds: this.o.pub.faucet.cooldownSeconds, retryAfterSeconds: x.retryAfterSeconds });
        if (x.action.kind === "create-accounts") r.accountsReady = null;
        const entry: LogEntry = { at: at(), what: describe(x.action), signatures: x.signatures, ...(x.error ? { error: x.error } : {}) };
        r.log = { ...r.log, lastActions: push(r.log.lastActions, entry) };
        if (!x.ok) r.log = { ...r.log, lastErrors: push(r.log.lastErrors, entry) };
        this.say(`${id}: ${entry.what}${x.ok ? ` ✓ ${x.signatures.join(", ")}` : ` failed: ${x.error}`}`);
      }
      const ok = (k: string) => results.some((x) => x.ok && x.action.kind === k);
      const cancelledAll = results.some((x) => x.ok && x.action.kind === "cancel" && x.action.index === "all");
      r.last = { snapshot: { ...u, orders }, quoting: ok("place") || (orders.length > 0 && !cancelledAll) };
      r.log = { ...r.log, failedRounds: results.some((x) => !x.ok) ? r.log.failedRounds + 1 : 0 };
    } catch (e) {
      const entry = { at: at(), what: "round", error: errorText(e) };
      r.log = { ...r.log, lastErrors: push(r.log.lastErrors, entry), failedRounds: r.log.failedRounds + 1 };
      this.say(`${id}: round failed: ${entry.error}`);
    }
  }

  async round() {
    const sh = await this.readShared();
    this.shared = sh;
    for (const r of this.agents) await this.step(r, sh);
    this.lastRoundAt = Date.now();
    const maker = this.agents.find((r) => r.def.kind === "market-maker");
    const h = maker ? healthInput(maker) : null;
    const expected = h !== null && notExpectedReason(sh.guardian, sh.feedActive, h.oracleAgeSlots, h.operator) === null;
    this.makerNotQuotingSince = expected && !h!.quoting ? this.makerNotQuotingSince ?? this.lastRoundAt : null;
    this.persist();
  }

  /** Runs rounds until stop(). */
  async run() {
    this.running = true;
    while (this.running) {
      await this.round().catch((e) => this.say(`round failed: ${errorText(e)}`));
      if (!this.running) break;
      await new Promise<void>((res) => { const t = setTimeout(res, this.o.roundMs); this.wake = () => { clearTimeout(t); res(); }; });
    }
  }
  stop() { this.running = false; this.wake?.(); }

  /** Cancels every agent's orders (3 attempts each), for shutdown. */
  async cancelAll() {
    for (const r of this.agents) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const u = await readUserSnapshot(this.o.conn, this.o.cfg, r.def.keypair.publicKey, r.accounts);
          if (!u.orders.some((o) => o.marketId === this.o.cfg.marketId)) break;
          const [x] = await r.executor.run([{ kind: "cancel", index: "all" }]);
          if (x.ok) { this.say(`${r.def.id}: cancelled all orders on shutdown ✓ ${x.signatures.join(", ")}`); break; }
          throw new Error(x.error);
        } catch (e) { this.say(`${r.def.id}: cancel on shutdown failed (attempt ${attempt}): ${errorText(e)}`); }
      }
    }
  }

  // ------------------------------------------------------------ operator commands (control API)

  private find(id: string): Runtime | undefined { return this.agents.find((r) => r.def.id === id); }
  ids() { return this.agents.map((r) => r.def.id); }

  /** Sets the operator state; false when there is no such agent. */
  setOperator(id: string, operator: Operator): boolean {
    const r = this.find(id);
    if (!r) return false;
    r.memory = { ...r.memory, operator };
    r.log = { ...r.log, transitions: push(r.log.transitions, { at: new Date().toISOString(), what: `operator: ${operator}` }) };
    this.say(`${id}: operator set ${operator}`);
    this.persist();
    return true;
  }
  /** Validates and stores a config patch (ConfigError on a violation); null when there is no such agent. */
  patchConfig(id: string, patch: unknown): AgentConfig | null {
    const r = this.find(id);
    if (!r) return null;
    r.config = applyPatch(r.config, patch, r.def.bounds);
    this.say(`${id}: config changed ${JSON.stringify(patch)}`);
    this.persist();
    return r.config;
  }

  // ------------------------------------------------------------ views

  views(): AgentView[] { return this.agents.map((r) => viewOf(r, this.o.market)); }

  health(now = Date.now()): Health {
    return healthOf({ now, startedAt: this.startedAt, lastRoundAt: this.lastRoundAt, roundMs: this.o.roundMs, shared: this.shared,
      makerNotQuotingSince: this.makerNotQuotingSince, agents: this.agents.map(healthInput) });
  }
}

/** GET /health. `expected`: the agent should act now (market OPEN, no claim, feed not active, oracle fresh, not paused
 *  or stopped by the operator). `quoting`: the maker has resting orders now. */
export interface Health {
  ok: boolean;
  problems: string[];
  marketMaker: { quoting: boolean; expected: boolean; reason: string };
  activity: { id: string; active: boolean; expected: boolean; reason: string }[];
  startedAt: string;
  lastRoundAt: string | null;
}
export interface HealthAgent {
  id: string; kind: AgentKind; operator: Operator; state: string; blockedReason: string | null; failedRounds: number;
  /** From the last snapshot; null before the first one. */
  lamports: bigint | null; oracleAgeSlots: bigint | null; quoting: boolean;
}
const healthInput = (r: Runtime): HealthAgent => ({
  id: r.def.id, kind: r.def.kind, operator: r.memory.operator, state: r.memory.state, blockedReason: r.memory.blockedReason, failedRounds: r.log.failedRounds,
  lamports: r.last?.snapshot.lamports ?? null, oracleAgeSlots: r.last?.snapshot.market.oracleAgeSlots ?? null, quoting: r.last?.quoting ?? false,
});
/** Grace after start: the deploy tool reads GET /health right after a restart. */
export const HEALTH_GRACE_MS = 60_000;
/** The maker may be expected and not quoting this long before it counts as a problem. */
export const NOT_QUOTING_MS = 60_000;
export const ERROR_LOOP_ROUNDS = 5;

/** GET /health before the first round has finished (also before the supervisor exists). */
export const startingHealth = (startedAt: number, botIds: string[]): Health => ({
  ok: true, problems: [], marketMaker: { quoting: false, expected: false, reason: "starting" },
  activity: botIds.map((id) => ({ id, active: false, expected: false, reason: "starting" })), startedAt: new Date(startedAt).toISOString(), lastRoundAt: null,
});

export function healthOf(i: { now: number; startedAt: number; lastRoundAt: number | null; roundMs: number; shared: Shared | null; makerNotQuotingSince: number | null; agents: HealthAgent[] }): Health {
  const at = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
  // before the first round ends nothing is known yet: healthy, nothing expected
  if (i.lastRoundAt === null) return startingHealth(i.startedAt, i.agents.filter((a) => a.kind === "activity-bot").map((a) => a.id));
  const problems: string[] = [], grace = i.now - i.startedAt < HEALTH_GRACE_MS;
  if (i.now - i.lastRoundAt > 3 * i.roundMs + 60_000) problems.push(`no round for ${Math.round((i.now - i.lastRoundAt) / 1000)} s`);
  const why = (a: HealthAgent) => notExpectedReason(i.shared?.guardian ?? null, i.shared?.feedActive ?? null, a.oracleAgeSlots, a.operator);
  const poor = (a: HealthAgent) => a.lamports !== null && a.lamports < MIN_SOL_LAMPORTS;
  for (const a of i.agents) {
    if (a.failedRounds >= ERROR_LOOP_ROUNDS) problems.push(`${a.id}: ${a.failedRounds} failed rounds in a row`);
    // SOL matters only to an agent that should act now; an idle one waits for funding (see `funding` below)
    if (poor(a) && why(a) === null) problems.push(`${a.id}: SOL below 0.005`);
  }
  /** Information, not a problem: an idle agent whose SOL is below the minimum. */
  const funding = (a: HealthAgent) => (poor(a) && why(a) !== null ? `; ${a.id} waiting for funding (SOL below 0.005)` : "");
  const m = i.agents.find((a) => a.kind === "market-maker");
  let marketMaker = { quoting: false, expected: false, reason: "no market maker" };
  if (m) {
    const no = why(m);
    marketMaker = { quoting: m.quoting, expected: no === null,
      reason: (no ?? (m.quoting ? "the maker is quoting" : `the maker has no resting orders${m.blockedReason ? `: ${m.blockedReason}` : ""}`)) + i.agents.filter((a) => a.kind === "market-maker").map(funding).join("") };
    if (!grace && marketMaker.expected && !m.quoting && i.makerNotQuotingSince !== null && i.now - i.makerNotQuotingSince > NOT_QUOTING_MS)
      problems.push(`${m.id}: expected to quote but not quoting for ${Math.round((i.now - i.makerNotQuotingSince) / 1000)} s (${marketMaker.reason})`);
  }
  const activity = i.agents.filter((a) => a.kind === "activity-bot").map((a) => {
    const no = why(a), active = a.state === "running";
    return { id: a.id, active, expected: no === null, reason: (no ?? (active ? "the bot is running" : `the bot is ${a.state}${a.blockedReason ? `: ${a.blockedReason}` : ""}`)) + funding(a) };
  });
  return { ok: problems.length === 0, problems, marketMaker, activity, startedAt: at(i.startedAt)!, lastRoundAt: at(i.lastRoundAt) };
}

/** GET /health of every market's supervisor in one answer: all problems; the maker counts as quoting and as expected
 *  when one market's maker is, so a market that is not open yet does not make the others look broken. With several
 *  markets, each market's part of the maker's reason starts with the market's slug. */
export function mergeHealth(ms: { market: string; health: Health }[]): Health {
  if (ms.length === 1) return ms[0].health;
  const hs = ms.map((m) => m.health), makers = hs.map((h) => h.marketMaker), rounds = hs.map((h) => h.lastRoundAt);
  return {
    ok: hs.every((h) => h.ok), problems: hs.flatMap((h) => h.problems),
    marketMaker: { quoting: makers.some((m) => m.quoting), expected: makers.some((m) => m.expected), reason: ms.map((m) => `${m.market}: ${m.health.marketMaker.reason}`).join("; ") },
    activity: hs.flatMap((h) => h.activity), startedAt: hs[0].startedAt,
    lastRoundAt: rounds.includes(null) ? null : rounds.reduce((a, b) => (a! < b! ? a : b)),
  };
}

/** One agent for GET /agents: the wire format AgentView (src/sdk/agents-api.ts). */
export type { AgentView };

/** Each field's inclusive bounds as numbers: a bound that names another field takes that field's current value. */
function resolvedBounds(config: AgentConfig, bounds: Record<string, [number | string, number | string]>): Record<string, [number, number]> {
  const v = config as unknown as Record<string, number>, at = (b: number | string) => (typeof b === "number" ? b : v[b]);
  return Object.fromEntries(Object.entries(bounds).map(([k, [lo, hi]]) => [k, [at(lo), at(hi)]]));
}

function viewOf(r: Runtime, market: string): AgentView {
  const u = r.last?.snapshot, p = u?.portfolio ?? null, value = valueOf(p), a = r.memory.acct;
  const str = (v: bigint | null | undefined) => (v === null || v === undefined ? null : v.toString());
  return {
    id: r.def.id, market, kind: r.def.kind, label: r.def.label, purpose: r.def.purpose, wallet: r.def.keypair.publicKey.toBase58(),
    state: r.memory.state, blockedReason: r.memory.blockedReason, operator: r.memory.operator,
    sol: str(u?.lamports), walletUsdc: str(u?.usdc), equity: str(p?.equity), pendingProfit: str(p ? p.position?.pendingProfit ?? 0n : null),
    position: u ? { side: p?.position?.side ?? "flat", qty: (signedPosition(p) < 0n ? -signedPosition(p) : signedPosition(p)).toString() } : null,
    pnlToday: value !== null && a.dayStartValue !== null ? str(value - a.dayStartValue) : null,
    pnlSinceStart: value !== null && a.firstValue !== null ? str(value - a.firstValue) : null,
    pnlBasis: "equity + pending profit, versus the value at 00:00 UTC (today) and at first start (since start), net of own deposits",
    orders: (u?.orders ?? []).map((o) => ({ index: o.index, side: o.side, price: o.price.toString(), qty: o.qty.toString() })),
    asOfSlot: u?.slot ?? null,
    lastActions: r.log.lastActions, lastErrors: r.log.lastErrors, transitions: r.log.transitions, failedRounds: r.log.failedRounds,
    config: r.config as unknown as Record<string, number>, bounds: resolvedBounds(r.config, r.def.bounds),
  };
}
