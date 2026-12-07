// Deployment of TransferFeeOracle (evm/src/TransferFeeOracle.sol). Build it first: (cd evm && forge build).
// It reads no Solana configuration, so that the EVM deploy needs no Solana settings.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ContractFactory, type Signer } from "ethers";
import { TRANSFER_FEE_ORACLE_ABI } from "./evm.ts";

const EVM_OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "evm", "out");

/** Sepolia: UMA's Optimistic Oracle V3, the Wormhole core contract (Wormhole chain 10002), and a test token on UMA's
 *  collateral whitelist that anybody can mint (symbol "USDC", 6 decimals; it is not Circle's test USDC). */
export const SEPOLIA = {
  chainId: 11155111, wormholeChain: 10002,
  optimisticOracleV3: "0xFd9e2642a170aDD10F53Ee14a93FcF2F31924944",
  wormholeCore: "0x4a8bc80Ed5a4067f1CCf107057b8270E0cC11A78",
  bondToken: "0x96d738c9Fd8Ab12d92ef215FE4cbd6A07F254799",
};
export interface OracleParams { optimisticOracleV3: string; wormholeCore: string; bondToken: string; bond: bigint; livenessSeconds: number; consistencyLevel: number }

export function artifact(name: string, file = `${name}.sol`): { abi: unknown[]; bytecode: string } {
  const f = path.join(EVM_OUT, file, `${name}.json`);
  if (!fs.existsSync(f)) throw new Error(`${f} not found; build the contracts first: (cd evm && forge build)`);
  const a = JSON.parse(fs.readFileSync(f, "utf8"));
  return { abi: a.abi, bytecode: a.bytecode.object };
}
export async function deployTransferFeeOracle(signer: Signer, p: OracleParams): Promise<{ address: string; txHash: string; block: number }> {
  const c = await new ContractFactory(TRANSFER_FEE_ORACLE_ABI, artifact("TransferFeeOracle").bytecode, signer)
    .deploy(p.optimisticOracleV3, p.wormholeCore, p.bondToken, p.bond, p.livenessSeconds, p.consistencyLevel);
  const rc = await c.deploymentTransaction()!.wait();
  return { address: await c.getAddress(), txHash: rc!.hash, block: rc!.blockNumber };
}
