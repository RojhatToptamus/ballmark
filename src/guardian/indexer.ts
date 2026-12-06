// Indexer: follows this market's transactions and keeps their history in the store. It polls the signatures of the
// market account, the Dex account (deposits and withdrawals do not touch the market) and the LimitMatcher program
// (orders touch only the books), fetches each new transaction once, and derives oracle updates, trades, market
// events and account activity from the core's events (sol_log_64) and the instruction data. A local validator keeps
// only minutes of history, so the indexer must run continuously; a gap after a longer outage cannot be filled from
// that node and is reported as a guardian warning. Progress is kept as a slot per followed account, not as a
// signature: a pruned signature cannot serve as a getSignaturesForAddress cursor. The LimitMatcher program is shared by
// every deployment on a cluster, so a fresh store starts at the deployment's first transaction, not at slot 0.
import { errorText } from "../redact.ts";
import { Connection, PublicKey, type ConfirmedSignatureInfo, type VersionedTransactionResponse } from "@solana/web3.js";
import * as L from "../percolator/index.ts";
import { LM } from "../percolator/index.ts";
import type { Activity, MarketEvent, Trade } from "../sdk/api-types.ts";
import type { ChainConfig } from "../sdk/config.ts";
import { bookFilters, portfolioFilters } from "../sdk/accounts.ts";
import { parseCoreEvents, type CoreEvent } from "../sdk/events.ts";
import { tradeFee } from "../sdk/math.ts";
import type { Store } from "./store.ts";
import { eventMessage, price, units, usdc, type EventBody } from "./events.ts";

type TradeEvent = Extract<CoreEvent, { type: "trade" }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type ActivityBody = DistributiveOmit<Activity, "id" | "signature" | "slot" | "blockTime">;
interface At { signature: string; slot: number; blockTime: number | null }
interface Party { owner: string; portfolio: string }
/** Transactions per getTransactions batch, and the wait per fetched transaction before the next batch. The public
 *  devnet endpoint refused batches of 8 or more getTransaction calls, and a second batch of 5 within about 3 seconds
 *  (measured 2026-12-03). A local validator has no such limit. */
const BATCH = { local: 25, public: 5 };
const SPACING_MS = { local: 0, public: 1_000 };
/** An answer that says the endpoint limits this client's request rate. */
const RATE_LIMITED = /\b429\b|too many requests|rate limit/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Signatures are listed again this many slots below each floor, for a node that listed them late (about a minute). */
const RESCAN_SLOTS = 150;
/** A listed transaction that the node does not return is asked for again in this many polls before it counts as a
 *  gap (unless its slot is older than the node's history). */
const MAX_TRIES = 5;
/** A node that cleans up its ledger answers with this when a request reaches purged slots. */
const CLEANED_UP = /cleaned up/i;

export class Indexer {
  health: { lastSlot: number | null; lastPollAt: string | null; lastError: string | null } = { lastSlot: null, lastPollAt: null, lastError: null };
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private tradeFeeBps = 0n;
  private ownersLoaded = false;
  private gapChecked = false;
  /** Accounts found to be neither a portfolio nor a book of this Dex. */
  private others = new Set<string>();
  private readonly market: string;
  private readonly dex: string;
  private readonly batchSize: number;
  private readonly spacingMs: number;
  private readonly pauseMs: number;
  /** No poll starts before this time (ms since epoch): set after the endpoint answered that the rate is too high. */
  private pausedUntil = 0;
  /** Listed transactions that the node did not return yet, and how often it did not. */
  private tries = new Map<string, number>();
  /** The market's EwmaOracle program: its cranks carry the oracle updates. */
  private oracleProgram: PublicKey | null;
  /** `conn` should not retry HTTP 429 itself (`disableRetryOnRateLimit`): after a rate-limit answer the indexer pauses
   *  `pauseMs` (default 15 s), so that the endpoint's budget can recover, and continues where it stopped. */
  constructor(private conn: Connection, private cfg: ChainConfig, private store: Store, private pollMs: number, opts: { pauseMs?: number; oracleProgram?: PublicKey } = {}) {
    this.oracleProgram = opts.oracleProgram ?? null;
    this.market = cfg.market.toBase58();
    this.dex = cfg.dex.toBase58();
    const local = cfg.cluster === "localnet";
    this.batchSize = local ? BATCH.local : BATCH.public;
    this.spacingMs = local ? SPACING_MS.local : SPACING_MS.public;
    this.pauseMs = opts.pauseMs ?? 15_000;
  }

  /** `onError` hears about a failed poll; the next poll starts again from the same slots. */
  start(onError: (message: string) => void = () => {}) {
    this.timer ??= setInterval(() => void this.poll().catch((e) => {
      const msg = errorText(e); // published in GET /health: no endpoint address with its key
      this.health.lastError = `${new Date().toISOString()} ${msg}`;
      onError(msg);
    }), this.pollMs);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** One round: fetch new signatures of the followed accounts, then process every new transaction in slot order. */
  async poll(): Promise<void> {
    if (this.busy || Date.now() < this.pausedUntil) return;
    this.busy = true;
    try {
      const slot = await this.conn.getSlot("confirmed");
      if (!this.ownersLoaded) { await this.loadOwners(); this.ownersLoaded = true; }
      const mk = await this.conn.getAccountInfo(this.cfg.market, "confirmed");
      if (mk) this.tradeFeeBps = L.parseMarket(mk.data).tradeFeeBps;
      // per followed account, the slot of the newest transaction processed; that slot is listed again and deduplicated
      const floors = this.store.meta<Record<string, number>>("floors") ?? {}, newest: Record<string, number> = {};
      if (!this.gapChecked) await this.checkGap(slot);
      const origin = await this.origin();
      const found = new Map<string, { slot: number; ok: boolean; pos: number }>();
      /** The lowest slot that a listing needed but that lay in purged history (null: none). */
      let purgedFrom: number | null = null;
      for (const address of [this.cfg.market, this.cfg.dex, this.cfg.limitMatcher]) {
        const key = address.toBase58(), floor = floors[key] ?? origin, from = Math.max(origin, floor - RESCAN_SLOTS);
        const { sigs, cleaned } = await this.listSince(address, from);
        let pos = 0;
        for (const s of sigs) {
          newest[key] = Math.max(newest[key] ?? floor, s.slot);
          if (!found.has(s.signature)) found.set(s.signature, { slot: s.slot, ok: s.err === null, pos: pos++ });
        }
        if (cleaned) purgedFrom = Math.min(purgedFrom ?? from, from);
      }
      // a listing reached purged history: if the store had not indexed that far, what lay there is lost
      if (purgedFrom !== null) await this.recordPurged(purgedFrom, slot);
      // oldest first; a list is newest first, so a higher position is older within the same slot
      const todo = [...found].filter(([sig]) => !this.store.isSeen(sig)).sort(([, a], [, b]) => a.slot - b.slot || b.pos - a.pos);
      let missing = 0, firstAvailable: number | null | undefined;
      /** Slot of the oldest listed transaction the node did not return: processing stops there until it does. */
      let heldAt: number | null = null;
      batches: for (let i = 0; i < todo.length; i += this.batchSize) {
        if (i > 0 && this.spacingMs) await sleep(this.batchSize * this.spacingMs);
        const batch = todo.slice(i, i + this.batchSize), live = batch.filter(([, s]) => s.ok).map(([sig]) => sig);
        const txs = live.length ? await this.fetch(live) : [];
        // JSON-RPC allows batch answers in any order, and the public devnet endpoint uses that: match each answer by
        // its own signature (the first one is the transaction's id), never by its position in the batch
        const bySig = new Map(txs.flatMap((tx) => (tx ? [[tx.transaction.signatures[0], tx] as const] : [])));
        await this.learnOwners([...bySig.values()]);
        for (const [sig, s] of batch) {
          const tx = bySig.get(sig);
          if (s.ok && !tx) {
            // a node of a load-balanced endpoint can list a transaction before it can return it: keep it unseen and
            // ask again, unless it is older than the node's history or was asked for too often
            if (firstAvailable === undefined) firstAvailable = await this.firstAvailable();
            const tries = (this.tries.get(sig) ?? 0) + 1;
            if (s.slot >= (firstAvailable ?? 0) && tries < MAX_TRIES) { this.tries.set(sig, tries); heldAt = s.slot; break batches; }
            this.tries.delete(sig);
            missing++;
          } else this.tries.delete(sig);
          try { this.store.atomic(() => { if (tx) this.process(sig, tx); this.store.markSeen(sig, s.slot); }); }
          catch (e) {
            // processing has no I/O, so the same error would repeat on every poll and stop all later history
            this.store.atomic(() => {
              this.store.markSeen(sig, s.slot);
              this.event({ signature: sig, slot: s.slot, blockTime: null }, `skipped:${sig}`, { type: "guardian", level: "warning" }, `Transaction ${sig} could not be indexed and was skipped: ${(e as Error).message}`);
            });
          }
        }
      }
      if (missing) this.event({ signature: null, slot, blockTime: null }, `gap:${slot}`, { type: "guardian", level: "warning" },
        `${missing} transaction(s) of this market were no longer available from the RPC node; the indexed history has a gap before slot ${slot}.`);
      // with a held transaction, no floor passes its slot and the history is complete only before it
      const held = (n: number) => (heldAt === null ? n : Math.min(n, heldAt));
      const next: Record<string, number> = { ...floors };
      for (const [k, v] of Object.entries(newest)) next[k] = held(v);
      const through = heldAt === null ? slot : heldAt - 1;
      this.store.setMeta("floors", next);
      this.store.setMeta("indexedThrough", through);
      this.health = { lastSlot: through, lastPollAt: new Date().toISOString(), lastError: null };
    } catch (e) {
      if (RATE_LIMITED.test((e as Error).message)) this.pausedUntil = Date.now() + this.pauseMs;
      throw e;
    } finally { this.busy = false; }
  }

  /** The slot from which history can concern this market: the oldest transaction of its Dex, which the deployment
   *  created before the market, the portfolios and the books. Older transactions of the shared LimitMatcher program
   *  belong to other deployments. 0 when the node keeps none of the Dex's transactions. Computed once. */
  private async origin(): Promise<number> {
    const known = this.store.meta<number>("origin");
    if (typeof known === "number") { await this.originTime(known); return known; }
    const { sigs } = await this.listSince(this.cfg.dex, 0);
    const oldest = sigs.at(-1)?.slot ?? 0, time = sigs.at(-1)?.blockTime ?? null;
    this.store.setMeta("origin", oldest);
    if (time !== null) this.store.setMeta("originTime", time);
    return oldest;
  }

  /** The block time of the origin (unix seconds), from which the store's history starts (GET /markets indexedSince).
   *  A store written before this was recorded asks the node once per process. */
  private originTimeAsked = false;
  private async originTime(origin: number) {
    if (origin === 0 || this.originTimeAsked || typeof this.store.meta<number>("originTime") === "number") return;
    this.originTimeAsked = true;
    let t: number | null = null;
    try { t = await this.conn.getBlockTime(origin); } catch { /* the block is gone or the node cannot tell */ }
    if (t !== null) this.store.setMeta("originTime", t);
  }

  /** At start: if the node's history begins after the slot the indexer had reached, transactions in between are
   *  lost to this store. */
  private async checkGap(slot: number) {
    const last = this.store.meta<number>("indexedThrough") ?? 0;
    const first = last > 0 ? await this.firstAvailable() : 0;
    if (first !== null && first > last + 1) this.gap(last, first, slot);
    this.gapChecked = true;
  }
  private gap(last: number, first: number, slot: number) {
    this.event({ signature: null, slot, blockTime: null }, `gap:${last}:${first}`, { type: "guardian", level: "warning" },
      `The indexer stopped at slot ${last} and the RPC node keeps history only from slot ${first}; transactions in between are missing from the indexed history.`);
  }
  /** A listing needed history from slot `from` and reached purged slots. That is a gap only when the node's history
   *  now starts after `from` and after the slot the store had indexed through; otherwise the purged slots lie below
   *  everything the store still needed (for example older transactions of the shared LimitMatcher program). */
  private async recordPurged(from: number, slot: number) {
    const last = this.store.meta<number>("indexedThrough") ?? 0, first = await this.firstAvailable();
    if (first !== null && first > from && first > last + 1) this.gap(last, first, slot);
  }

  /** The first slot of the node's history, or null when the node does not tell: not every RPC provider serves
   *  getFirstAvailableBlock, and the gap checks are a report, not a condition for indexing. A rate-limit answer is
   *  passed on, so that the indexer pauses. */
  private async firstAvailable(): Promise<number | null> {
    try { return await this.conn.getFirstAvailableBlock(); }
    catch (e) { if (RATE_LIMITED.test((e as Error).message)) throw e; return null; }
  }

  /** Signatures of `address` from the newest down to slot `from`, newest first. A node that cleans up its ledger can
   *  still list signatures of purged slots and then fails the whole page with "slot cleaned up". The page then shrinks
   *  (1000, 100, 10, 1 signatures), so that every signature above the purged slots is still listed; `cleaned` says that
   *  the listing stopped at purged history. */
  private async listSince(address: PublicKey, from: number): Promise<{ sigs: ConfirmedSignatureInfo[]; cleaned: boolean }> {
    const sigs: ConfirmedSignatureInfo[] = [];
    let before: string | undefined, limit = 1000;
    for (;;) {
      let page: ConfirmedSignatureInfo[];
      try { page = await this.conn.getSignaturesForAddress(address, { before, limit }, "confirmed"); }
      catch (e) {
        if (!CLEANED_UP.test((e as Error).message)) throw e;
        if (limit > 1) { limit = Math.max(1, Math.floor(limit / 10)); continue; }
        return { sigs, cleaned: true };
      }
      for (const s of page) { if (s.slot < from) return { sigs, cleaned: false }; sigs.push(s); }
      if (page.length < limit) return { sigs, cleaned: false };
      before = page[page.length - 1].signature;
    }
  }

  /** Transactions of `sigs`. If the batch fails because a slot was purged, each one is asked for alone, and a purged
   *  one counts as not returned (then it is a gap when its slot is older than the node's history). */
  private async fetch(sigs: string[]): Promise<(VersionedTransactionResponse | null)[]> {
    const opts = { commitment: "confirmed", maxSupportedTransactionVersion: 0 } as const;
    try { return await this.conn.getTransactions(sigs, opts); }
    catch (e) {
      if (!CLEANED_UP.test((e as Error).message)) throw e;
      const out: (VersionedTransactionResponse | null)[] = [];
      for (const sig of sigs) {
        try { out.push(await this.conn.getTransaction(sig, opts)); }
        catch (e2) { if (!CLEANED_UP.test((e2 as Error).message)) throw e2; out.push(null); }
      }
      return out;
    }
  }

  /** Owners of portfolios and books that instructions in `txs` touch and the store does not know yet. */
  private async learnOwners(txs: (VersionedTransactionResponse | null)[]) {
    const unknown = new Set<string>();
    for (const tx of txs) {
      if (!tx) continue;
      const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses ?? undefined });
      for (const ix of tx.transaction.message.compiledInstructions) {
        const program = keys.get(ix.programIdIndex);
        if (!program?.equals(this.cfg.percolator) && !program?.equals(this.cfg.limitMatcher)) continue;
        for (const k of ix.accountKeyIndexes) {
          const a = keys.get(k)!.toBase58();
          if (!this.others.has(a) && !this.store.ownerOf(a, "portfolio") && !this.store.ownerOf(a, "book")) unknown.add(a);
        }
      }
    }
    if (!unknown.size) return;
    const list = [...unknown];
    for (let i = 0; i < list.length; i += 100) {
      const infos = await this.conn.getMultipleAccountsInfo(list.slice(i, i + 100).map((a) => new PublicKey(a)), "confirmed");
      infos.forEach((info, j) => {
        const a = list[i + j];
        if (info?.owner.equals(this.cfg.percolator) && L.accountKind(info.data) === "portfolio" && L.parsePortfolio(info.data).dex.equals(this.cfg.dex))
          this.store.setOwner(a, L.parsePortfolio(info.data).owner.toBase58(), "portfolio");
        else if (info?.owner.equals(this.cfg.limitMatcher) && LM.isBook(info.data) && LM.parseBook(info.data).dex.equals(this.cfg.dex))
          this.store.setOwner(a, LM.parseBook(info.data).owner.toBase58(), "book");
        else if (info) this.others.add(a); // a program, sysvar, market, token account, or an account of another Dex
      });
    }
  }

  /** Owners of every portfolio and book of this Dex, read once at start. */
  async loadOwners() {
    const [pfs, bks] = await Promise.all([
      this.conn.getProgramAccounts(this.cfg.percolator, { commitment: "confirmed", filters: portfolioFilters(this.cfg), dataSlice: { offset: L.PflOff.owner, length: 32 } }),
      this.conn.getProgramAccounts(this.cfg.limitMatcher, { commitment: "confirmed", filters: bookFilters(this.cfg), dataSlice: { offset: LM.BOOK_OFF.owner, length: 32 } }),
    ]);
    this.store.atomic(() => {
      for (const p of pfs) this.store.setOwner(p.pubkey.toBase58(), new PublicKey(p.account.data).toBase58(), "portfolio");
      for (const b of bks) this.store.setOwner(b.pubkey.toBase58(), new PublicKey(b.account.data).toBase58(), "book");
    });
  }

  private event(at: { signature: string | null; slot: number; blockTime: number | null }, id: string, body: EventBody, text?: string) {
    const when = at.blockTime !== null ? new Date(at.blockTime * 1000).toISOString() : new Date().toISOString();
    this.store.addEvent({ ...body, id, at: when, slot: at.slot, signature: at.signature, message: eventMessage(body, text) } as MarketEvent);
  }
  private activity(owner: string, at: At, id: string, body: ActivityBody) {
    this.store.addActivity(owner, { ...body, id, signature: at.signature, slot: at.slot, blockTime: at.blockTime } as Activity);
  }

  private process(signature: string, tx: VersionedTransactionResponse) {
    const msg = tx.transaction.message, keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses ?? undefined });
    const events = parseCoreEvents(tx.meta?.logMessages ?? [], this.cfg.percolator);
    const at: At = { signature, slot: tx.slot, blockTime: tx.blockTime ?? null };
    const created = new Map<string, { portfolio?: string; book?: string }>();
    const entry = (owner: string) => { const e = created.get(owner) ?? {}; created.set(owner, e); return e; };
    let fills = 0;
    msg.compiledInstructions.forEach((ix, i) => {
      const program = keys.get(ix.programIdIndex), a = ix.accountKeyIndexes.map((k) => keys.get(k)!.toBase58()), data = Buffer.from(ix.data);
      const evs = events.filter((e) => e.instruction === i);
      const id = `${signature}:${i}`;
      if (program?.equals(this.cfg.limitMatcher)) {
        if (data[0] === 0 && a[3] === this.dex) { this.store.setOwner(a[0], a[1], "book"); entry(a[1]).book = a[0]; return; }
        const owner = this.store.ownerOf(a[0], "book");
        if (!owner) return;
        if (data[0] === 1 && data.length >= 54 && data.readBigUInt64LE(6) === this.cfg.marketId)
          this.activity(owner, at, id, { type: "order_placed", side: data[3] ? "bid" : "ask", price: data.readBigUInt64LE(14).toString(), qty: data.readBigUInt64LE(30).toString(), index: data[1] });
        else if (data[0] === 3) this.activity(owner, at, id, { type: "order_cancelled", index: data[1] });
        else if (data[0] === 4) this.activity(owner, at, id, { type: "order_cancelled", index: null });
        return;
      }
      // EwmaOracle's crank (op 1; accounts: config, market, ...) calls the core's UpdateOracle: the core's event in
      // the same top-level instruction carries the new mark.
      if (this.oracleProgram && program?.equals(this.oracleProgram)) {
        if (data[0] === 1 && a[1] === this.market) for (const e of evs) if (e.type === "oracle") this.store.addMark({ ...at, price: e.price });
        return;
      }
      if (!program?.equals(this.cfg.percolator)) return;
      switch (data[0]) {
        case L.IX.UpdateMarketAuth: // role 3, exactly 10 bytes: SetMaxOi (patch C4)
          if (a[0] === this.market && data[1] === 3 && data.length === 10) this.event(at, id, { type: "oi_cap_changed", maxOi: data.readBigUInt64LE(2).toString() });
          return;
        case L.IX.UpdateOracle:
          if (a[0] === this.market) for (const e of evs) if (e.type === "oracle") this.store.addMark({ ...at, price: e.price });
          return;
        case L.IX.InitPortfolio:
          if (a[0] === this.dex) { this.store.setOwner(a[1], a[2], "portfolio"); entry(a[2]).portfolio = a[1]; }
          return;
        case L.IX.DepositCollateral: case L.IX.WithdrawCollateral: {
          const owner = a[0] === this.dex ? this.store.ownerOf(a[1], "portfolio") : null;
          for (const e of evs) if (owner && (e.type === "deposit" || e.type === "withdraw")) this.activity(owner, at, id, { type: e.type, amount: e.amount.toString(), capitalAfter: e.capitalAfter.toString() });
          return;
        }
        case L.IX.Trade: { // bilateral, both owners sign (test scripts); the account in the long slot is shown as the taker
          if (a[1] !== this.market) return;
          // that account buys when opening (0), covering a short in a hand-off (3) or netting (4); it sells when closing
          // its long (1) or handing it off (2)
          const mode = data[1], longSlotBuys = mode === 0 || mode === 3 || mode === 4;
          const subs = evs.filter((e): e is TradeEvent => e.type === "trade" && e.marketId === this.cfg.marketId);
          if (subs.length) this.fill(at, fills++, longSlotBuys, { owner: a[3], portfolio: a[2] }, { owner: a[5], portfolio: a[4] }, subs);
          return;
        }
        case L.IX.TradeWithMatcher: {
          const k = data[1];
          for (let leg = 0; leg < k; leg++) {
            if (a[6 + leg] !== this.market) continue;
            const mode = data[2 + 18 * leg], takerIsLong = data[3 + 18 * leg] !== 0;
            const takerBuys = (mode !== L.TRADE_MODE.CLOSE && takerIsLong) || (mode === L.TRADE_MODE.CLOSE && !takerIsLong);
            const subs = evs.filter((e): e is TradeEvent => e.type === "trade" && e.marketId === this.cfg.marketId);
            const maker = this.store.ownerOf(a[5], "book") ?? this.store.ownerOf(a[3], "portfolio") ?? a[3];
            if (subs.length) this.fill(at, fills++, takerBuys, { owner: a[2], portfolio: a[1] }, { owner: maker, portfolio: a[3] }, subs);
          }
          return;
        }
        case L.IX.Liquidate: if (a[1] === this.market) this.liquidation(at, i, a[2], evs); return;
        case L.IX.ForceClosePair: {
          if (a[1] !== this.market) return;
          const markPrice = this.store.markAt(at.slot) ?? "0";
          for (const e of evs) if (e.type === "forceClose") for (const pf of [a[2], a[3]]) {
            const owner = this.store.ownerOf(pf, "portfolio");
            if (owner) this.activity(owner, at, `${id}:${pf}`, { type: "force_close", qty: e.qty.toString(), markPrice });
          }
          return;
        }
      }
    });
    for (const [owner, c] of created) if (c.portfolio) this.activity(owner, at, `${signature}:created`, { type: "account_created", portfolio: c.portfolio, book: c.book ?? null });
  }

  /** One matcher fill (or bilateral trade): up to three sub-trade events at one price. Trade fees follow the core:
   *  an open charges both sides, a hand-off the side that receives the position, a close nothing. The price-impact
   *  fee is in no event; it is known to be zero for a side that did not pay the spread, and unknown otherwise. */
  private fill(at: At, seq: number, takerBuys: boolean, taker: Party, maker: Party, subs: TradeEvent[]) {
    let qty = 0n, takerFee = 0n, makerFee = 0n, takerImpact = false, makerImpact = false;
    for (const e of subs) {
      qty += e.qty;
      const fee = tradeFee(e.qty, e.markPrice, this.tradeFeeBps), buyerPays = e.execPrice > e.markPrice, sellerPays = e.execPrice < e.markPrice;
      if (e.mode === 0 || (e.mode === 2 && takerBuys) || (e.mode === 3 && !takerBuys)) takerFee += fee;
      if (e.mode === 0 || (e.mode === 2 && !takerBuys) || (e.mode === 3 && takerBuys)) makerFee += fee;
      if (e.mode !== 1) { takerImpact ||= takerBuys ? buyerPays : sellerPays; makerImpact ||= takerBuys ? sellerPays : buyerPays; }
    }
    const price = subs[0].execPrice.toString(), markPrice = subs[0].markPrice.toString(), side = takerBuys ? "buy" : "sell";
    const fees = (impact: boolean, fee: bigint) => (impact ? null : { trade: fee.toString(), impact: "0" });
    const t: Trade = { id: `${at.signature}:${seq}`, signature: at.signature, slot: at.slot, blockTime: at.blockTime, takerSide: side,
      qty: qty.toString(), price, markPrice, taker, maker, fees: fees(takerImpact, takerFee) };
    this.store.addTrade(t);
    this.activity(taker.owner, at, `${t.id}:taker`, { type: "trade", role: "taker", side, qty: t.qty, price, markPrice, fees: t.fees });
    this.activity(maker.owner, at, `${t.id}:maker`, { type: "trade", role: "maker", side: takerBuys ? "sell" : "buy", qty: t.qty, price, markPrice, fees: fees(makerImpact, makerFee) });
  }

  /** The event has the fee, the shortfall and the raw basis closed. Size, mark and ADL come from the keeper's record
   *  of its own liquidation, which a simulation produced before sending: they are used only if the executed event is
   *  the one the simulation showed. Otherwise, and for another liquidator, `qty` is the raw basis closed (before the
   *  ADL index, so not units) and the sentence says so. */
  private liquidation(at: At, i: number, portfolio: string, evs: CoreEvent[]) {
    const e = evs.find((x) => x.type === "liquidate");
    if (!e || e.type !== "liquidate") return;
    const fee = e.fee.toString(), shortfall = e.shortfall.toString(), id = `${at.signature}:${i}`;
    const recorded = this.store.liquidation(at.signature), x = recorded?.expected;
    const same = !!recorded && (!x || (x.rawClose === e.rawClose.toString() && x.fee === fee && x.shortfall === shortfall));
    if (recorded && !same) this.event(at, `${id}:mismatch`, { type: "guardian", level: "warning" },
      `The keeper's liquidation ${at.signature} executed differently from its simulation; its size and ADL details are not shown.`);
    const d = same ? recorded : null;
    const owner = d?.owner ?? this.store.ownerOf(portfolio, "portfolio") ?? portfolio;
    const qty = d?.qty ?? e.rawClose.toString(), markPrice = d?.markPrice ?? this.store.markAt(at.slot) ?? "0";
    const text = d ? undefined : `A position with a raw basis of ${units(e.rawClose)} was liquidated near the mark ${price(markPrice)}; liquidation fee ${usdc(fee)}${shortfall !== "0" ? `, uncovered loss ${usdc(shortfall)}` : ""}. The raw basis is the size before the ADL index; this guardian did not send the liquidation, so the size in units is not known.`;
    const qtyKind = d ? "units" : "raw";
    this.event(at, `${id}:liquidation`, { type: "liquidation", owner, portfolio, qty, qtyKind, fee, shortfall, markPrice }, text);
    this.activity(owner, at, id, { type: "liquidation", qty, qtyKind, fee, shortfall, markPrice });
    if (!d?.adl) return;
    const { side, closedQty, indexBefore, indexAfter, wallets } = d.adl;
    this.event(at, `${id}:adl`, { type: "adl", side, closedQty, indexBefore, indexAfter });
    for (const w of wallets) this.activity(w.owner, at, `${id}:adl:${w.portfolio}`, { type: "adl", side, qtyBefore: w.qtyBefore, qtyAfter: w.qtyAfter, markPrice });
  }
}
