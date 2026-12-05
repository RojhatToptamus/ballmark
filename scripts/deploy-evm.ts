// Deploy TransferFeeOracle on Sepolia (or on a local fork of it). Build first: (cd evm && forge build).
// Usage: EVM_RPC_URL=... EVM_PRIVATE_KEY=0x... pnpm deploy:evm
//   ORACLE_LIVENESS_SECONDS   challenge period (default 7200, UMA's default; a short one such as 120 for a test)
//   ORACLE_BOND               bond in whole test tokens (default 1000)
//   ORACLE_CONSISTENCY_LEVEL  Wormhole: 200 = the guardians sign at once (default, for tests), 201 = safe,
//                             any other value such as 1 = finalized (about 15 minutes on Ethereum)
// The contract has no owner: these values cannot be changed later. The account also receives test tokens for bonds.
// Prints the lines for .env. A market's feed is bound to this contract when the market is created (pnpm bootstrap).
import { Contract, JsonRpcProvider, Wallet } from "ethers";
import { deployTransferFeeOracle, SEPOLIA } from "../src/oracle/evm-deploy.ts";
import { ERC20_ABI } from "../src/oracle/evm.ts";

const env = (name: string, fallback?: string) => { const v = process.env[name] ?? fallback; if (v === undefined || v === "") throw new Error(`set ${name}`); return v; };
const provider = new JsonRpcProvider(env("EVM_RPC_URL"), undefined, { staticNetwork: true, cacheTimeout: -1 }), wallet = new Wallet(env("EVM_PRIVATE_KEY"), provider);
const chainId = Number((await provider.getNetwork()).chainId);
if (chainId !== SEPOLIA.chainId) throw new Error(`the EVM endpoint (${new URL(env("EVM_RPC_URL")).host}) serves chain ${chainId}; this prototype deploys on Sepolia (${SEPOLIA.chainId}) and its local forks only`);
const bond = BigInt(env("ORACLE_BOND", "1000")) * 1_000_000n, livenessSeconds = Number(env("ORACLE_LIVENESS_SECONDS", "7200")), consistencyLevel = Number(env("ORACLE_CONSISTENCY_LEVEL", "200"));
console.log(`deployer ${wallet.address}, balance ${Number(await provider.getBalance(wallet.address)) / 1e18} ETH`);
const token = new Contract(SEPOLIA.bondToken, ERC20_ABI, wallet);
if (((await token.balanceOf(wallet.address)) as bigint) < 10n * bond) {
  await (await token.mint(wallet.address, 10n * bond)).wait();
  console.log(`minted ${10n * bond / 1_000_000n} test tokens (${SEPOLIA.bondToken}) for bonds`);
}
const c = await deployTransferFeeOracle(wallet, { ...SEPOLIA, bond, livenessSeconds, consistencyLevel });
console.log(`TransferFeeOracle deployed in transaction ${c.txHash}: bond ${bond / 1_000_000n} test tokens, challenge period ${livenessSeconds} s, Wormhole consistency level ${consistencyLevel}`);
console.log(`\nTRANSFER_FEE_ORACLE=${c.address}\nEVM_FROM_BLOCK=${c.block}`);
