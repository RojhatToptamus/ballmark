// The indexer against a fake RPC node whose history is pruned, as a local validator prunes it every 512 slots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey, TransactionMessage, type ConfirmedSignatureInfo, type VersionedTransactionResponse } from "@solana/web3.js";
import * as L from "../../src/percolator/index.ts";
import { Indexer } from "../../src/guardian/indexer.ts";
import { Store } from "../../src/guardian/store.ts";
import type { ChainConfig } from "../../src/sdk/config.ts";

const key = () => Keypair.generate().publicKey;
const cfg: ChainConfig = { cluster: "localnet", percolator: key(), limitMatcher: key(), dex: key(), mint: key(), mintDecimals: 6, vault: key(), market: key(), marketId: 1n };
const oracle = Keypair.generate().publicKey;

/** A node that knows oracle updates of the market, newest first, and forgets everything below `first`. */
class FakeNode {
  /** Oracle updates, or with `liquidate` a keeper liquidation of `portfolio` with that executed event. */
  txs: { signature: string; slot: number; price: bigint; liquidate?: { portfolio: PublicKey; rawClose: bigint; fee: bigint; shortfall: bigint } }[] = [];
  first = 0;
  slot = 100;
  /** The node does not serve getFirstAvailableBlock, as some RPC providers do not. */
  noFirstBlock = false;
  /** Transactions of other followed addresses (the Dex, the LimitMatcher program) that carry no core event, newest first. */
  other = new Map<string, { signature: string; slot: number }[]>();
  /** Every signature passed to getTransactions. */
  requested: string[] = [];
  /** Answers the next getTransactions calls with a rate-limit error. */
  refuse = 0;
  calls = 0;
  /** Answers getTransactions batches in reverse order, as JSON-RPC allows. */
  reverse = false;
  /** Signatures the node lists but does not return yet, with the number of answers without data left. */
  late = new Map<string, number>();
  /** Slots below this were purged, but the signature index still lists them: a listing page that reaches one fails
   *  ("slot cleaned up"), as an Agave node with a small ledger limit does. */
  purgedBelow = 0;
  /** Transactions purged after they were listed: fetching them fails ("slot cleaned up"). */
  purgedSigs = new Set<string>();
  add(slot: number, price: bigint) { this.txs.unshift({ signature: `sig${slot}`, slot, price }); this.slot = Math.max(this.slot, slot + 2); }
  addLiquidation(slot: number, liquidate: NonNullable<FakeNode["txs"][number]["liquidate"]>) { this.txs.unshift({ signature: `sig${slot}`, slot, price: 0n, liquidate }); this.slot = Math.max(this.slot, slot + 2); }
  addOther(address: { toBase58(): string }, slot: number) {
    const k = address.toBase58(), list = this.other.get(k) ?? [];
    list.unshift({ signature: `${k.slice(0, 6)}-${slot}`, slot });
    this.other.set(k, list);
  }
  prune(first: number) { this.first = first; this.txs = this.txs.filter((t) => t.slot >= first); }
  conn(): Connection {
    const node = this, market = Buffer.alloc(L.MARKET_SIZE);
    market.writeUInt32LE(L.MAGIC.MARKET, 0);
    market.writeBigUInt64LE(20n, L.MktOff.tradeFeeBps);
    return {
      getSlot: async () => { node.calls++; return node.slot; },
      getFirstAvailableBlock: async () => { if (node.noFirstBlock) throw new Error("failed to get first available block: Method not found"); return node.first; },
      getAccountInfo: async () => ({ data: market, owner: cfg.percolator, lamports: 1, executable: false }),
      getProgramAccounts: async () => [],
      getMultipleAccountsInfo: async (keys: unknown[]) => keys.map(() => null),
      async getSignaturesForAddress(address: { equals(k: unknown): boolean; toBase58(): string }, o: { before?: string; until?: string; limit?: number }): Promise<ConfirmedSignatureInfo[]> {
        if (!address.equals(cfg.market)) {
          const list = node.other.get(address.toBase58()) ?? [], from = o.before ? list.findIndex((t) => t.signature === o.before) + 1 : 0;
          return list.slice(from, from + (o.limit ?? 1000)).map((t) => ({ signature: t.signature, slot: t.slot, err: null, memo: null, blockTime: null }));
        }
        for (const ref of [o.before, o.until]) if (ref && !node.txs.some((t) => t.signature === ref)) throw new Error(`failed to get signatures for address: Transaction ${ref} not found`);
        const from = o.before ? node.txs.findIndex((t) => t.signature === o.before) + 1 : 0;
        const page = node.txs.slice(from, from + (o.limit ?? 1000));
        if (page.some((t) => t.slot < node.purgedBelow)) throw new Error("failed to get signatures for address: slot cleaned up");
        return page.map((t) => ({ signature: t.signature, slot: t.slot, err: null, memo: null, blockTime: null }));
      },
      async getTransaction(sig: string) {
        if (node.purgedSigs.has(sig)) throw new Error("failed to get transaction: slot cleaned up");
        return (await fetchMany([sig]))[0];
      },
      getTransactions: (sigs: string[]) => fetchMany(sigs),
    } as unknown as Connection;
    async function fetchMany(sigs: string[]): Promise<(VersionedTransactionResponse | null)[]> {
      {
        if (node.refuse > 0) { node.refuse--; throw new Error("failed to get transactions: Too many requests for a specific RPC call"); }
        if (sigs.some((s) => node.purgedSigs.has(s))) throw new Error("failed to get transactions: slot cleaned up");
        node.requested.push(...sigs);
        const answers = sigs.map((s) => {
          const left = node.late.get(s) ?? 0;
          if (left > 0) { node.late.set(s, left - 1); return null; }
          const o = [...node.other.values()].flat().find((x) => x.signature === s);
          if (o) {
            const message = new TransactionMessage({ payerKey: oracle, recentBlockhash: key().toBase58(), instructions: [] }).compileToV0Message();
            return { slot: o.slot, blockTime: null, transaction: { message, signatures: [s] }, meta: { err: null, logMessages: [], fee: 0, preBalances: [], postBalances: [] } } as unknown as VersionedTransactionResponse;
          }
          const t = node.txs.find((x) => x.signature === s);
          if (!t) return null;
          const lq = t.liquidate, hex = (v: bigint) => `0x${v.toString(16)}`;
          const ix = lq ? L.liquidate(cfg.percolator, cfg, { market: cfg.market, portfolio: lq.portfolio, liquidatorToken: key(), mode: 0 })
            : L.updateOracle(cfg.percolator, { market: cfg.market, oracleAuth: oracle, price: t.price });
          const message = new TransactionMessage({ payerKey: oracle, recentBlockhash: key().toBase58(), instructions: [ix] }).compileToV0Message();
          const event = lq ? `Program log: 0x3, ${hex(cfg.marketId << 8n)}, ${hex(lq.rawClose)}, ${hex(lq.fee)}, ${hex(lq.shortfall)}` : `Program log: 0x1, 0x1, 0x${t.price.toString(16)}, 0x0, 0x0`;
          const logs = [`Program ${cfg.percolator.toBase58()} invoke [1]`, event, `Program ${cfg.percolator.toBase58()} success`];
          return { slot: t.slot, blockTime: null, transaction: { message, signatures: [s] }, meta: { err: null, logMessages: logs, fee: 0, preBalances: [], postBalances: [] } } as unknown as VersionedTransactionResponse;
        });
        return node.reverse ? answers.reverse() : answers;
      }
    }
  }
}

test("pruned history does not stop the indexer, and nothing is indexed twice", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.add(10, 5_000_000n);
  node.add(11, 5_010_000n);
  await ix.poll();
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => [m.slot, m.price]), [[10, "5000000"], [11, "5010000"]]);
  node.prune(11); // the oldest transaction, and with it any cursor that pointed at it, is gone
  node.add(12, 5_020_000n);
  await ix.poll();
  node.prune(12);
  node.add(13, 5_030_000n);
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [10, 11, 12, 13]);
  assert.equal(ix.health.lastError, null);
  assert.equal(store.events().items.length, 0, "no gap: every transaction was read before it was pruned");
});

test("after an outage longer than the node's history, the gap is reported once at start", async () => {
  const node = new FakeNode(), store = new Store(":memory:");
  node.add(10, 5_000_000n);
  await new Indexer(node.conn(), cfg, store, 1_000).poll();
  node.add(20, 5_010_000n);
  node.prune(500);
  node.add(600, 5_020_000n);
  const restarted = new Indexer(node.conn(), cfg, store, 1_000);
  await restarted.poll();
  await restarted.poll();
  const warnings = store.events().items.filter((e) => e.type === "guardian");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /stopped at slot 100 and the RPC node keeps history only from slot 500/);
  assert.deepEqual(store.marks().map((m) => m.slot), [10, 600]);
});

test("a fresh store starts at the deployment's first transaction, not at the shared LimitMatcher's history", async () => {
  const node = new FakeNode(), store = new Store(":memory:");
  for (const slot of [1, 2, 3, 4, 5]) node.addOther(cfg.limitMatcher, slot); // orders of an older deployment
  node.addOther(cfg.dex, 8); // this deployment creates its Dex
  node.add(10, 5_000_000n);
  node.addOther(cfg.limitMatcher, 12); // an order in this market
  const ix = new Indexer(node.conn(), cfg, store, 1_000);
  await ix.poll();
  assert.equal(ix.health.lastError, null);
  assert.deepEqual(node.requested.sort(), [`${cfg.dex.toBase58().slice(0, 6)}-8`, `${cfg.limitMatcher.toBase58().slice(0, 6)}-12`, "sig10"].sort(),
    "only transactions from the Dex's first slot on are fetched");
  node.addOther(cfg.limitMatcher, 14);
  node.requested = [];
  await ix.poll();
  assert.deepEqual(node.requested, [`${cfg.limitMatcher.toBase58().slice(0, 6)}-14`]);
  assert.deepEqual(store.marks().map((m) => m.slot), [10]);
});

test("after a rate-limit answer the indexer pauses, then continues where it stopped", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000, { pauseMs: 100 });
  node.add(10, 5_000_000n);
  node.refuse = 1;
  await assert.rejects(ix.poll(), /Too many requests/);
  const calls = node.calls;
  await ix.poll();
  assert.equal(node.calls, calls, "no request during the pause");
  await new Promise((r) => setTimeout(r, 120));
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [10]);
  assert.equal(ix.health.lastError, null);
});

test("a batch answered out of order is matched by signature, not by position", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.reverse = true;
  node.add(10, 5_000_000n);
  node.add(11, 5_010_000n);
  node.add(12, 5_020_000n);
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => [m.signature, m.slot, m.price]), [["sig10", 10, "5000000"], ["sig11", 11, "5010000"], ["sig12", 12, "5020000"]]);
});

test("a transaction listed before the node can return it is held, not lost", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.add(10, 5_000_000n);
  node.add(11, 5_010_000n);
  node.add(12, 5_020_000n);
  node.late.set("sig11", 2);
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [10], "processing stops at the transaction that is not available yet");
  assert.equal(ix.health.lastSlot, 10, "the history is reported complete only before it");
  await ix.poll();
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [10, 11, 12]);
  assert.equal(ix.health.lastSlot, 100);
  assert.equal(store.events().items.length, 0, "no gap");
});

test("a transaction older than the node's history is a gap at once", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.add(10, 5_000_000n);
  node.add(11, 5_010_000n);
  node.late.set("sig10", 99);
  node.first = 11;
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [11]);
  assert.match(store.events().items[0]?.message ?? "", /1 transaction\(s\) of this market were no longer available/);
});

test("a keeper liquidation shows its size and ADL only if it executed as simulated; another liquidator's shows raw basis", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  const portfolio = key(), executed = { portfolio, rawClose: 100_000_000n, fee: 1_000_000n, shortfall: 0n };
  const details = (fee: string) => ({ portfolio: portfolio.toBase58(), owner: "alice", side: "long" as const, qty: "95000000", markPrice: "5000000",
    expected: { rawClose: "100000000", fee, shortfall: "0" }, adl: { side: "short" as const, closedQty: "40000000", indexBefore: "1000000000", indexAfter: "950000000", wallets: [] } });
  node.add(10, 5_000_000n);
  node.addLiquidation(11, executed);
  node.addLiquidation(12, executed);
  node.addLiquidation(13, executed);
  store.setLiquidation("sig11", details("1000000")); // as simulated
  store.setLiquidation("sig12", details("2000000")); // the executed fee differs from the simulation
  await ix.poll();
  const ev = store.events({ limit: 50 }).items, at = (sig: string, type: string) => ev.filter((e) => e.signature === sig && e.type === type);
  assert.equal(at("sig11", "liquidation")[0]?.message, "A position of 95 units was liquidated at the mark $5.00m; liquidation fee 1.00 test USDC.");
  assert.equal(at("sig11", "adl").length, 1);
  assert.match(at("sig12", "guardian")[0]?.message ?? "", /executed differently from its simulation/);
  assert.equal(at("sig12", "adl").length, 0, "no ADL details from a simulation that did not match");
  for (const sig of ["sig12", "sig13"]) assert.match(at(sig, "liquidation")[0]?.message ?? "", /raw basis of 100 was liquidated.*size in units is not known/);
  assert.deepEqual(["sig11", "sig12", "sig13"].map((sig) => (at(sig, "liquidation")[0] as { qtyKind?: string } | undefined)?.qtyKind), ["units", "raw", "raw"]);
});

test("a ledger that purges slots: listing stops at purged history without failing, and a gap is recorded only for lost history", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.add(10, 5_000_000n);
  node.add(20, 5_010_000n);
  node.add(30, 5_020_000n);
  node.purgedBelow = 15; node.first = 15; // slot 10 is purged but still in the signature index
  await ix.poll();
  assert.equal(ix.health.lastError, null, "the poll does not fail");
  assert.deepEqual(store.marks().map((m) => m.slot), [20, 30]);
  const gaps = () => store.events().items.filter((e) => e.id.startsWith("gap:"));
  assert.equal(gaps().length, 1, "the store started before the purged slot: what lay there is a recorded gap");
  node.add(40, 5_030_000n);
  await ix.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [20, 30, 40]);
  assert.equal(gaps().length, 1, "later polls reach the same purged slot, but the store had indexed past it: no new gap");
});

test("a batch that fails because one of its transactions was purged after listing: the others are indexed, the purged one is a gap", async () => {
  const node = new FakeNode(), store = new Store(":memory:"), ix = new Indexer(node.conn(), cfg, store, 1_000);
  node.add(10, 5_000_000n);
  node.add(20, 5_010_000n);
  node.purgedSigs.add("sig10"); node.first = 15;
  await ix.poll();
  assert.equal(ix.health.lastError, null);
  assert.deepEqual(store.marks().map((m) => m.slot), [20]);
  assert.match(store.events().items.map((e) => e.message).join(" | "), /1 transaction\(s\) of this market were no longer available from the RPC node/);
});

test("a node without getFirstAvailableBlock: polls complete after a restart and a late transaction is still held", async () => {
  const node = new FakeNode(), store = new Store(":memory:");
  node.add(10, 5_000_000n);
  await new Indexer(node.conn(), cfg, store, 1_000).poll();
  node.noFirstBlock = true;
  node.add(11, 5_010_000n);
  node.add(12, 5_020_000n);
  node.late.set("sig12", 1);
  const restarted = new Indexer(node.conn(), cfg, store, 1_000);
  await restarted.poll();
  assert.ok(restarted.health.lastPollAt, "the first poll after a restart completes (GET /health needs it)");
  assert.equal(restarted.health.lastError, null);
  assert.deepEqual(store.marks().map((m) => m.slot), [10, 11]);
  await restarted.poll();
  assert.deepEqual(store.marks().map((m) => m.slot), [10, 11, 12]);
  assert.equal(store.events().items.length, 0, "no gap is reported when the node cannot tell");
});
