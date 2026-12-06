import { cancelOrderIxs, chainConfig, depositIxs, placeOrderIxs } from "@ballmark/sdk";
import type { PublicConfig } from "@ballmark/sdk/api-types";
import { Keypair, TransactionMessage, type TransactionInstruction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { describeTransaction } from "./describeTx";

const key = () => Keypair.generate().publicKey.toBase58();
const config = {
  cluster: "localnet", rpcUrl: "http://x", programs: { percolator: key(), limitMatcher: key() }, dex: key(), mint: key(), mintDecimals: 6, vault: key(),
  market: { slug: "1", address: key(), id: "1", oracleAuthority: key(), player: { name: "P", club: null, position: null }, params: {} },
  oiCapUsdc: "0", faucet: { enabled: false, usdc: "0", solLamports: "0", cooldownSeconds: 0 },
} as unknown as PublicConfig;
const chain = chainConfig(config);
const owner = Keypair.generate().publicKey;
const message = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: owner, recentBlockhash: key(), instructions: ixs }).compileToV0Message();

describe("describeTransaction", () => {
  it("leads with a deposit and its accounts", () => {
    const s = describeTransaction(message(depositIxs(chain, owner, { portfolio: Keypair.generate().publicKey }, 1_000_000_000n)), chain)!;
    expect(s.title).toBe("Deposit 1,000.00 test USDC");
    expect(s.button).toBe("Sign deposit");
    expect(s.rows.map((r) => r.label)).toEqual(["From", "To"]);
  });
  it("reads a limit order's side, size, price and slot", () => {
    const s = describeTransaction(message(placeOrderIxs(chain, owner, { book: Keypair.generate().publicKey }, { side: "ask", price: 5_020_000n, qty: 5_000_000n, index: 2, flags: 0 })), chain)!;
    expect(s.title).toBe("Place a sell order for 5 units at $5.02m");
    expect(s.rows[0].value).toMatch(/^3 of 8/);
  });
  it("reads a cancellation", () => {
    expect(describeTransaction(message(cancelOrderIxs(chain, owner, { book: Keypair.generate().publicKey }, "all")), chain)!.title).toBe("Cancel all your orders");
  });
  it("knows nothing about other programs", () => {
    expect(describeTransaction(message([]), chain)).toBeNull();
  });
});
