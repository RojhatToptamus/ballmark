// Typed form of the deployment addresses in GET /config: everything the SDK needs to read and trade one market.
import { PublicKey } from "@solana/web3.js";
import type { Cluster, PublicConfig } from "./api-types.ts";

export interface ChainConfig {
  cluster: Cluster;
  percolator: PublicKey;
  limitMatcher: PublicKey;
  dex: PublicKey;
  /** Test-USDC mint and the Dex vault that holds all collateral. */
  mint: PublicKey;
  mintDecimals: number;
  vault: PublicKey;
  market: PublicKey;
  marketId: bigint;
}

export function chainConfig(c: PublicConfig): ChainConfig {
  return {
    cluster: c.cluster,
    percolator: new PublicKey(c.programs.percolator),
    limitMatcher: new PublicKey(c.programs.limitMatcher),
    dex: new PublicKey(c.dex),
    mint: new PublicKey(c.mint),
    mintDecimals: c.mintDecimals,
    vault: new PublicKey(c.vault),
    market: new PublicKey(c.market.address),
    marketId: BigInt(c.market.id),
  };
}
