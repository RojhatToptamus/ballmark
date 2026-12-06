// Persistent store of one market: SQLite through node:sqlite, one file per market in the data directory. It holds
// the guardian's state, structured market events, and the history the indexer derives from on-chain transactions
// (oracle updates, trades, account activity). Rows are stored in their wire format (src/sdk/api-types.ts).
import { DatabaseSync } from "node:sqlite";
import type { AuditEntry } from "./auth.ts";
import type { Activity, MarkPoint, MarketEvent, OracleUpdateKind, Page, Trade } from "../sdk/api-types.ts";

/** Details the keeper records for its own liquidations when it signs them. The chain event does not carry them. */
export interface LiquidationDetails {
  portfolio: string;
  owner: string;
  side: "long" | "short";
  /** Effective position size before the liquidation, after ADL. */
  qty: string;
  markPrice: string;
  /** The liquidate event of the simulation. The details are used only if the executed event is the same. */
  expected?: { rawClose: string; fee: string; shortfall: string };
  /** The opposite side's ADL index before and after, from a simulation of the liquidation; null when unchanged. */
  adl: { side: "long" | "short"; closedQty: string; indexBefore: string; indexAfter: string; wallets: { owner: string; portfolio: string; qtyBefore: string; qtyAfter: string }[] } | null;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS seen (signature TEXT PRIMARY KEY, slot INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS marks (signature TEXT PRIMARY KEY, slot INTEGER NOT NULL, block_time INTEGER, price TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS marks_by_slot ON marks (slot);
  CREATE TABLE IF NOT EXISTS oracle_kinds (signature TEXT PRIMARY KEY, kind TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS trades (ord INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, slot INTEGER NOT NULL, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS activity (ord INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, slot INTEGER NOT NULL, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS trades_by_slot ON trades (slot, ord);
  CREATE INDEX IF NOT EXISTS activity_by_owner ON activity (owner, slot, ord);
  CREATE TABLE IF NOT EXISTS events (ord INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, slot INTEGER NOT NULL, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS events_by_slot ON events (slot, ord);
  CREATE TABLE IF NOT EXISTS owners (account TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS liquidations (signature TEXT PRIMARY KEY, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit (ord INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, username TEXT NOT NULL, client TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT NOT NULL);
`;
export const MAX_PAGE = 500;
/** Format of the guardian's stored state (the store and the files next to it). Raise it when a release writes state
 *  that an older release would read wrongly; an older release then refuses to start on it, and a rollback restores
 *  the copy of the data directory taken before the switch (deploy/README.md). */
export const STATE_VERSION = 1;
const pageSize = (limit?: number) => Math.min(Math.max(1, Math.floor(limit ?? 50)), MAX_PAGE);
/** Lists are ordered by slot, then by insertion: a row the indexer adds late still lands at its slot. The cursor
 *  `slot:ord` names the last row of a page. */
const cursor = (before?: string): [number, number] => {
  const m = before ? /^(\d+):(\d+)$/.exec(before) : null;
  return m ? [Number(m[1]), Number(m[2])] : [Number.MAX_SAFE_INTEGER, 0];
};
const ORDER = "(slot, ord) < (?, ?) ORDER BY slot DESC, ord DESC LIMIT ?";
type Row = { ord: number; slot: number; json: string };
function page<T>(rows: Row[], limit: number): Page<T> {
  const items = rows.slice(0, limit), last = items[items.length - 1];
  return { items: items.map((r) => JSON.parse(r.json) as T), nextBefore: rows.length > limit ? `${last.slot}:${last.ord}` : null };
}

export class Store {
  private db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(SCHEMA);
  }
  close() { this.db.close(); }

  /** Run `fn` atomically. */
  atomic<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  meta<T>(key: string): T | null {
    const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return r ? JSON.parse(r.value) as T : null;
  }
  /** Refuse state written by a newer release; record this release's format otherwise. */
  claimStateVersion(own = STATE_VERSION) {
    const stored = this.meta<number>("stateVersion") ?? 0;
    if (stored > own) throw new Error(`the data directory holds state of format ${stored}, written by a newer release; this release reads format ${own} and up to it only. Restore the backup taken before that release (deploy/README.md)`);
    if (stored < own) this.setMeta("stateVersion", own);
  }
  /** Operator sign-ins and actions (src/guardian/auth.ts). No API route serves them. */
  addAudit(e: AuditEntry) {
    this.db.prepare("INSERT INTO audit (at, kind, username, client, ok, detail) VALUES (?, ?, ?, ?, ?, ?)").run(e.at, e.kind, e.username, e.client, e.ok ? 1 : 0, e.detail);
  }
  /** The latest `limit` audit entries, newest first. */
  audit(limit = 100): AuditEntry[] {
    const rows = this.db.prepare("SELECT at, kind, username, client, ok, detail FROM audit ORDER BY ord DESC LIMIT ?").all(limit) as unknown as (Omit<AuditEntry, "ok"> & { ok: number })[];
    return rows.map((r) => ({ ...r, ok: r.ok === 1 }));
  }
  setMeta(key: string, value: unknown) { this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value)); }

  // ---- indexer bookkeeping
  isSeen = (signature: string) => this.db.prepare("SELECT 1 FROM seen WHERE signature = ?").get(signature) !== undefined;
  markSeen(signature: string, slot: number) { this.db.prepare("INSERT OR IGNORE INTO seen (signature, slot) VALUES (?, ?)").run(signature, slot); }
  setOwner(account: string, owner: string, kind: "portfolio" | "book") { this.db.prepare("INSERT OR REPLACE INTO owners (account, owner, kind) VALUES (?, ?, ?)").run(account, owner, kind); }
  ownerOf(account: string, kind: "portfolio" | "book"): string | null {
    return (this.db.prepare("SELECT owner FROM owners WHERE account = ? AND kind = ?").get(account, kind) as { owner: string } | undefined)?.owner ?? null;
  }
  setLiquidation(signature: string, d: LiquidationDetails) { this.db.prepare("INSERT OR REPLACE INTO liquidations (signature, json) VALUES (?, ?)").run(signature, JSON.stringify(d)); }
  liquidation(signature: string): LiquidationDetails | null {
    const r = this.db.prepare("SELECT json FROM liquidations WHERE signature = ?").get(signature) as { json: string } | undefined;
    return r ? JSON.parse(r.json) : null;
  }

  // ---- mark history
  addMark(p: { signature: string; slot: number; blockTime: number | null; price: bigint }) {
    this.db.prepare("INSERT OR IGNORE INTO marks (signature, slot, block_time, price) VALUES (?, ?, ?, ?)").run(p.signature, p.slot, p.blockTime, p.price.toString());
  }
  /** Recorded by the guardian for every oracle update it sends; other updates read as "unknown". */
  setOracleKind(signature: string, kind: OracleUpdateKind) { this.db.prepare("INSERT OR REPLACE INTO oracle_kinds (signature, kind) VALUES (?, ?)").run(signature, kind); }
  /** Oldest first. With `since`: the first `limit` points after that slot; otherwise the latest `limit` points. */
  marks(q: { since?: number; limit?: number } = {}): MarkPoint[] {
    const limit = Math.min(Math.max(1, Math.floor(q.limit ?? 1000)), 5000);
    const select = "SELECT m.signature, m.slot, m.block_time, m.price, COALESCE(k.kind, 'unknown') AS kind FROM marks m LEFT JOIN oracle_kinds k ON k.signature = m.signature";
    const rows = (q.since !== undefined
      ? this.db.prepare(`${select} WHERE m.slot > ? ORDER BY m.slot ASC LIMIT ?`).all(q.since, limit)
      : this.db.prepare(`SELECT * FROM (${select} ORDER BY m.slot DESC LIMIT ?) ORDER BY slot ASC`).all(limit)) as { signature: string; slot: number; block_time: number | null; price: string; kind: OracleUpdateKind }[];
    return rows.map((r) => ({ slot: r.slot, blockTime: r.block_time, price: r.price, kind: r.kind, signature: r.signature }));
  }
  /** The last indexed oracle update with a block time at or before `time` (unix seconds). */
  markAtTime(time: number): { price: string; slot: number; blockTime: number } | null {
    const r = this.db.prepare("SELECT price, slot, block_time FROM marks WHERE block_time IS NOT NULL AND block_time <= ? ORDER BY block_time DESC, slot DESC LIMIT 1").get(time) as { price: string; slot: number; block_time: number } | undefined;
    return r ? { price: r.price, slot: r.slot, blockTime: r.block_time } : null;
  }
  /** Indexed oracle updates with a block time in (`from`, `to`] (unix seconds), oldest first. */
  marksBetween(from: number, to: number): { price: string; slot: number; blockTime: number }[] {
    return (this.db.prepare("SELECT price, slot, block_time FROM marks WHERE block_time IS NOT NULL AND block_time > ? AND block_time <= ? ORDER BY slot ASC").all(from, to) as { price: string; slot: number; block_time: number }[])
      .map((r) => ({ price: r.price, slot: r.slot, blockTime: r.block_time }));
  }
  /** The latest indexed oracle update of one kind that has a block time. */
  latestMarkOfKind(kind: OracleUpdateKind): { price: string; slot: number; blockTime: number } | null {
    const r = this.db.prepare("SELECT m.price, m.slot, m.block_time FROM marks m JOIN oracle_kinds k ON k.signature = m.signature WHERE k.kind = ? AND m.block_time IS NOT NULL ORDER BY m.slot DESC LIMIT 1").get(kind) as { price: string; slot: number; block_time: number } | undefined;
    return r ? { price: r.price, slot: r.slot, blockTime: r.block_time } : null;
  }
  /** The mark in effect at `slot`: the last indexed oracle update at or before it. */
  markAt(slot: number): string | null {
    return (this.db.prepare("SELECT price FROM marks WHERE slot <= ? ORDER BY slot DESC LIMIT 1").get(slot) as { price: string } | undefined)?.price ?? null;
  }

  // ---- trades, activity, events (newest first, cursor = the row's insertion order)
  addTrade(t: Trade) { this.db.prepare("INSERT OR IGNORE INTO trades (id, slot, json) VALUES (?, ?, ?)").run(t.id, t.slot, JSON.stringify(t)); }
  trades(q: { limit?: number; before?: string } = {}): Page<Trade> {
    const limit = pageSize(q.limit);
    return page(this.db.prepare(`SELECT ord, slot, json FROM trades WHERE ${ORDER}`).all(...cursor(q.before), limit + 1) as Row[], limit);
  }
  /** Quantity and price of every indexed trade with a block time after `time` (unix seconds), and whether a trade
   *  without a block time could fall in that window: one that is later than every trade or mark known to be at or
   *  before `time`. */
  tradesAfter(time: number): { trades: { qty: bigint; price: bigint }[]; undated: boolean } {
    const rows = this.db.prepare("SELECT json_extract(json, '$.qty') AS qty, json_extract(json, '$.price') AS price FROM trades WHERE json_extract(json, '$.blockTime') > ?").all(time) as { qty: string; price: string }[];
    const known = this.db.prepare(`SELECT MAX(s) AS s FROM (
      SELECT MAX(slot) AS s FROM trades WHERE json_extract(json, '$.blockTime') <= ?
      UNION ALL SELECT MAX(slot) AS s FROM marks WHERE block_time IS NOT NULL AND block_time <= ?)`).get(time, time) as { s: number | null };
    const undated = this.db.prepare("SELECT 1 FROM trades WHERE json_extract(json, '$.blockTime') IS NULL AND slot > ? LIMIT 1").get(known.s ?? -1) !== undefined;
    return { trades: rows.map((r) => ({ qty: BigInt(r.qty), price: BigInt(r.price) })), undated };
  }
  /** Fills after `time` (unix seconds) with the owners of both sides, for the split between users and operator accounts. */
  tradePartiesAfter(time: number): { qty: bigint; price: bigint; taker: string | null; maker: string | null }[] {
    const rows = this.db.prepare(`SELECT json_extract(json, '$.qty') AS qty, json_extract(json, '$.price') AS price, json_extract(json, '$.taker.owner') AS taker,
      json_extract(json, '$.maker.owner') AS maker FROM trades WHERE json_extract(json, '$.blockTime') > ?`).all(time) as { qty: string; price: string; taker: string | null; maker: string | null }[];
    return rows.map((r) => ({ qty: BigInt(r.qty), price: BigInt(r.price), taker: r.taker, maker: r.maker }));
  }
  /** Time (unix seconds) of the latest gap in the indexed history: a range of transactions the node no longer had,
   *  or a transaction that could not be indexed. null when there is none. */
  lastGapTime(): number | null {
    const r = this.db.prepare("SELECT json_extract(json, '$.at') AS at FROM events WHERE id LIKE 'gap:%' OR id LIKE 'skipped:%' ORDER BY json_extract(json, '$.at') DESC LIMIT 1").get() as { at: string } | undefined;
    return r ? Math.floor(Date.parse(r.at) / 1000) : null;
  }
  addActivity(owner: string, a: Activity) { this.db.prepare("INSERT OR IGNORE INTO activity (id, owner, slot, json) VALUES (?, ?, ?, ?)").run(a.id, owner, a.slot, JSON.stringify(a)); }
  activity(owner: string, q: { limit?: number; before?: string } = {}): Page<Activity> {
    const limit = pageSize(q.limit);
    return page(this.db.prepare(`SELECT ord, slot, json FROM activity WHERE owner = ? AND ${ORDER}`).all(owner, ...cursor(q.before), limit + 1) as Row[], limit);
  }
  addEvent(e: MarketEvent) { this.db.prepare("INSERT OR IGNORE INTO events (id, slot, json) VALUES (?, ?, ?)").run(e.id, e.slot, JSON.stringify(e)); }
  events(q: { limit?: number; before?: string } = {}): Page<MarketEvent> {
    const limit = pageSize(q.limit);
    return page(this.db.prepare(`SELECT ord, slot, json FROM events WHERE ${ORDER}`).all(...cursor(q.before), limit + 1) as Row[], limit);
  }
}
