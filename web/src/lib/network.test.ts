import { describe, expect, it } from "vitest";
import { GENESIS, identifyNetwork } from "./network";

const LOCAL = "9Qg1T7GmGd7TzXQrsfE5cJAkmKUmB5Yp3ZCC3BH6Yyrf";

describe("identifyNetwork", () => {
  it("refuses mainnet whatever the configuration says", () => {
    expect(identifyNetwork("localnet", GENESIS.mainnet)).toEqual({ kind: "mainnet" });
    expect(identifyNetwork("devnet", GENESIS.mainnet)).toEqual({ kind: "mainnet" });
  });
  it("offers the test wallet on a local validator and on devnet", () => {
    expect(identifyNetwork("localnet", LOCAL)).toMatchObject({ name: "localnet", testWallet: true, pollMs: 2000 });
    expect(identifyNetwork("devnet", GENESIS.devnet)).toMatchObject({ name: "devnet", testWallet: true, pollMs: 4000 });
    expect(identifyNetwork("custom", GENESIS.devnet)).toMatchObject({ name: "devnet", testWallet: true });
  });
  it("does not offer it elsewhere", () => {
    expect(identifyNetwork("devnet", LOCAL)).toMatchObject({ name: "custom", testWallet: false });
    expect(identifyNetwork("custom", LOCAL)).toMatchObject({ name: "custom", testWallet: false });
    expect(identifyNetwork("localnet", GENESIS.testnet)).toMatchObject({ name: "testnet", testWallet: false });
  });
});
