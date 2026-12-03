// verifyChainConfig: the configuration a browser loads must describe the accounts on chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import * as L from "../../src/percolator/index.ts";
import { verifyChainConfig } from "../../src/sdk/verify.ts";
import type { ChainConfig } from "../../src/sdk/config.ts";

const key = () => Keypair.generate().publicKey;
const percolator = key(), dex = key(), mint = key(), market = key();
const cfg: ChainConfig = { cluster: "localnet", percolator, limitMatcher: key(), dex, mint, mintDecimals: 6, vault: L.deriveDexVault(percolator, dex)[0], market, marketId: 3n };

function dexData(o: { mint?: PublicKey; vault?: PublicKey } = {}) {
  const b = Buffer.alloc(L.DEX_SIZE);
  b.writeUInt32LE(L.MAGIC.DEX, 0); b.writeUInt8(6, L.DexOff.decimals);
  (o.mint ?? mint).toBuffer().copy(b, L.DexOff.quoteMint); (o.vault ?? cfg.vault).toBuffer().copy(b, L.DexOff.vaultPda);
  return b;
}
function marketData(o: { dex?: PublicKey; id?: bigint } = {}) {
  const b = Buffer.alloc(L.MARKET_SIZE);
  b.writeUInt32LE(L.MAGIC.MARKET, 0); b.writeBigUInt64LE(o.id ?? 3n, L.MktOff.marketId); (o.dex ?? dex).toBuffer().copy(b, L.MktOff.dex);
  return b;
}
const node = (accounts: { dex?: Buffer; market?: Buffer; marketOwner?: PublicKey }) => ({
  getMultipleAccountsInfo: async () => [
    { executable: true, owner: key(), data: Buffer.alloc(0), lamports: 1 }, { executable: true, owner: key(), data: Buffer.alloc(0), lamports: 1 },
    { executable: false, owner: percolator, data: accounts.dex ?? dexData(), lamports: 1 },
    { executable: false, owner: accounts.marketOwner ?? percolator, data: accounts.market ?? marketData(), lamports: 1 },
  ],
}) as unknown as Connection;

test("a configuration that matches the chain passes", async () => {
  assert.deepEqual(await verifyChainConfig(node({}), cfg), { ok: true, problems: [] });
});

test("a configuration that names other accounts is reported", async () => {
  assert.deepEqual((await verifyChainConfig(node({ dex: dexData({ mint: key() }) }), cfg)).problems, ["the Dex's collateral mint is not the configured mint"]);
  assert.deepEqual((await verifyChainConfig(node({ market: marketData({ dex: key() }) }), cfg)).problems, ["the market does not belong to the configured Dex"]);
  assert.deepEqual((await verifyChainConfig(node({ marketOwner: key() }), cfg)).problems, ["the market account does not belong to the core program"]);
  const otherVault = { ...cfg, vault: key() };
  assert.deepEqual((await verifyChainConfig(node({}), otherVault)).problems, ["the Dex's vault is not the configured vault", "the configured vault is not the Dex's vault address"]);
});
