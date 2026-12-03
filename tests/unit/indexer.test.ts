// The indexer against a fake RPC node whose history is pruned, as a local validator prunes it every 512 slots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, TransactionMessage, type ConfirmedSignatureInfo, type VersionedTransactionResponse } from "@solana/web3.js";
import * as L from "../../src/percolator/index.ts";
import { Indexer } from "../../src/guardian/indexer.ts";
import { Store } from "../../src/guardian/store.ts";
import type { ChainConfig } from "../../src/sdk/config.ts";

const key = () => Keypair.generate().publicKey;
const cfg: ChainConfig = { cluster: "localnet", percolator: key(), limitMatcher: key(), dex: key(), mint: key(), mintDecimals: 6, vault: key(), market: key(), marketId: 1n };
const oracle = Keypair.generate().publicKey;

/** A node that knows oracle updates of the market, newest first, and forgets everything below `first`. */
class FakeNode {
  txs: { signature: string; slot: number; price: bigint }[] = [];
  first = 0;
  slot = 100;
  add(slot: number, price: bigint) { this.txs.unshift({ signature: `sig${slot}`, slot, price }); this.slot = Math.max(this.slot, slot + 2); }
  prune(first: number) { this.first = first; this.txs = this.txs.filter((t) => t.slot >= first); }
  conn(): Connection {
    const node = this, market = Buffer.alloc(L.MARKET_SIZE);
    market.writeUInt32LE(L.MAGIC.MARKET, 0);
    market.writeBigUInt64LE(20n, L.MktOff.tradeFeeBps);
    return {
      getSlot: async () => node.slot,
      getFirstAvailableBlock: async () => node.first,
      getAccountInfo: async () => ({ data: market, owner: cfg.percolator, lamports: 1, executable: false }),
      getProgramAccounts: async () => [],
      getMultipleAccountsInfo: async (keys: unknown[]) => keys.map(() => null),
      async getSignaturesForAddress(address: { equals(k: unknown): boolean }, o: { before?: string; until?: string; limit?: number }): Promise<ConfirmedSignatureInfo[]> {
        if (!address.equals(cfg.market)) return [];
        for (const ref of [o.before, o.until]) if (ref && !node.txs.some((t) => t.signature === ref)) throw new Error(`failed to get signatures for address: Transaction ${ref} not found`);
        const from = o.before ? node.txs.findIndex((t) => t.signature === o.before) + 1 : 0;
        return node.txs.slice(from, from + (o.limit ?? 1000)).map((t) => ({ signature: t.signature, slot: t.slot, err: null, memo: null, blockTime: null }));
      },
      async getTransactions(sigs: string[]): Promise<(VersionedTransactionResponse | null)[]> {
        return sigs.map((s) => {
          const t = node.txs.find((x) => x.signature === s);
          if (!t) return null;
          const ix = L.updateOracle(cfg.percolator, { market: cfg.market, oracleAuth: oracle, price: t.price });
          const message = new TransactionMessage({ payerKey: oracle, recentBlockhash: key().toBase58(), instructions: [ix] }).compileToV0Message();
          const logs = [`Program ${cfg.percolator.toBase58()} invoke [1]`, `Program log: 0x1, 0x1, 0x${t.price.toString(16)}, 0x0, 0x0`, `Program ${cfg.percolator.toBase58()} success`];
          return { slot: t.slot, blockTime: null, transaction: { message, signatures: [s] }, meta: { err: null, logMessages: logs, fee: 0, preBalances: [], postBalances: [] } } as unknown as VersionedTransactionResponse;
        });
      },
    } as unknown as Connection;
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
