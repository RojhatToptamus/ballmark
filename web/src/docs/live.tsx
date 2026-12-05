// Live deployment values for the docs: from GET /config when the guardian answers, otherwise the values saved below,
// which are labeled as saved. The docs never wait for the guardian.
import type { PublicConfig } from "@ballmark/sdk/api-types";
import { useNetwork } from "../network/NetworkProvider";

export const SAVED_AT = "5 December 2026";

export interface Deployment {
  source: "live" | "saved";
  core: string; limitMatcher: string; ewmaOracle: string; fixingFeed: string;
  market: string; marketId: string; feed: string; oracleAuthority: string; dex: string; mint: string; vault: string;
  wormholeSolana: string; transferFeeOracle: string; emitterChain: number;
  params: { imBps: number; mmBps: number; tradeFeeBps: number; liqFeeBps: number; maxMoveBps: number; impactFeeBps: number; maxStalenessSlots: number; exitWindowSlots: number; premiumDecaySlots: number };
  oiCapUsdc: number; faucetUsdc: number; faucetSol: number;
}

/** GET /config of https://ballmark.fun on 5 December 2026. */
const SAVED: Omit<Deployment, "source"> = {
  core: "4wgFUSYLAbGezLQGxkyrrh6gY1EjSxDFSBUsitsLZQfG",
  limitMatcher: "BvwH5v1QExiVNc63JiuetggW7Y47qPQTqWSd5RFE66Aw",
  ewmaOracle: "8aRF1opBjUcqbYhCYaNtsM45PhpHsTZpCzTfzNgrdqS2",
  fixingFeed: "5V6cPHvyKvuNVSXLkQkDx1tbzc7zekJVH1PJpzCfQq7T",
  market: "2hEE1wYHcPwUBmuQuhVkfyUtfj8xGmu7cddqfHVKEz5A",
  marketId: "1",
  feed: "4VSDP9DS2JXhG9k6fTbbnfhhW3hyE4RgZ3SsrsW1Nhe1",
  oracleAuthority: "HEu3akYMvLLxsga9Ls4dFKTQ3yEftVg6oaQqTup4es1i",
  dex: "AD4ZGUi6j3b3grzNoKqsThphmEjgSKwrrUG2DWnNfX5d",
  mint: "5dtftpUUDaLJPVdtCEYot8o1zfP4HdbyzEKK1BiehtTi",
  vault: "86L6JYLXU9DxoWnt2M5mf4VH8HNuBZwKKtx4fnQVKyMv",
  wormholeSolana: "3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5",
  transferFeeOracle: "0xBF73a0EDd7495ad1dF3D16909417a17039623233",
  emitterChain: 10002,
  params: { imBps: 10000, mmBps: 2000, tradeFeeBps: 20, liqFeeBps: 100, maxMoveBps: 300, impactFeeBps: 10000, maxStalenessSlots: 9000, exitWindowSlots: 750, premiumDecaySlots: 4800 },
  oiCapUsdc: 25000, faucetUsdc: 10000, faucetSol: 0.02,
};

/** Fixed on Sepolia, not in GET /config: UMA's Optimistic Oracle V3 and the Wormhole core contract, and the
 *  TransferFeeOracle's challenge period and bond (read from the contract on 5 December 2026). */
export const SEPOLIA = {
  uma: "0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944",
  wormhole: "0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78",
  challengeSeconds: 300,
  bondTokens: 1000,
};

function fromConfig(c: PublicConfig): Deployment {
  const o = c.oracle;
  const num = (v: string | undefined, fallback: number) => (v === undefined ? fallback : Number(v) / 1e6);
  return {
    source: "live",
    core: c.programs.percolator, limitMatcher: c.programs.limitMatcher,
    ewmaOracle: o?.oracleProgram ?? SAVED.ewmaOracle, fixingFeed: o?.feedProgram ?? SAVED.fixingFeed,
    market: c.market.address, marketId: c.market.id, feed: o?.feed ?? SAVED.feed, oracleAuthority: c.market.oracleAuthority,
    dex: c.dex, mint: c.mint, vault: c.vault,
    wormholeSolana: o?.wormholeProgram ?? SAVED.wormholeSolana, transferFeeOracle: o?.transferFeeOracle ?? SAVED.transferFeeOracle,
    emitterChain: o?.emitterChain ?? SAVED.emitterChain,
    params: { ...SAVED.params, ...c.market.params },
    oiCapUsdc: num(c.oiCapUsdc, SAVED.oiCapUsdc),
    faucetUsdc: num(c.faucet?.usdc, SAVED.faucetUsdc),
    faucetSol: c.faucet ? Number(c.faucet.solLamports) / 1e9 : SAVED.faucetSol,
  };
}

export function useDeployment(): Deployment {
  const data = useNetwork().config.data;
  if (data && data.cluster === "devnet") {
    try {
      return fromConfig(data);
    } catch {
      // a configuration of another shape: fall through to the saved values
    }
  }
  return { source: "saved", ...SAVED };
}

export const explorer = {
  address: (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`,
  tx: (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
};
export const etherscan = {
  address: (a: string) => `https://sepolia.etherscan.io/address/${a}`,
  tx: (h: string) => `https://sepolia.etherscan.io/tx/${h}`,
};
export const wormholescan = {
  emitter: (a: string) => `https://wormholescan.io/#/txs?address=${a}&network=Testnet`,
  vaa: (chain: number, emitter: string, seq: number) => `https://wormholescan.io/#/tx/${chain}/${emitter.toLowerCase().replace(/^0x/, "").padStart(64, "0")}/${seq}?network=Testnet`,
};
