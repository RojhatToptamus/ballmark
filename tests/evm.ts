// A local EVM chain for the end-to-end run: anvil as a fork of Sepolia, so UMA's Optimistic Oracle V3 and the Wormhole
// core contract are the deployed ones. Time is moved forward instead of waiting for a challenge period, and UMA's
// vote is replaced by evm/test/MockVote.sol so that a dispute can be decided at once.
import { spawn, type ChildProcess } from "child_process";
import os from "os";
import path from "path";
import fs from "fs";
import { Contract, ContractFactory, HDNodeWallet, JsonRpcProvider, Wallet, encodeBytes32String } from "ethers";
import { artifact, SEPOLIA } from "../src/oracle/evm-deploy.ts";
import { ERC20_ABI } from "../src/oracle/evm.ts";

/** anvil's accounts: the first keys of its well-known test mnemonic. They hold test ether on the fork only. */
const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";
const FINDER_ABI = ["function owner() view returns (address)", "function changeImplementationAddress(bytes32 interfaceName, address implementationAddress)"];

export class Fork {
  provider: JsonRpcProvider; rpc: string;
  private constructor(private proc: ChildProcess, port: number) { this.rpc = `http://127.0.0.1:${port}`; this.provider = undefined as never; }
  static async start(port = Number(process.env.ANVIL_PORT ?? 18545), forkUrl = process.env.EVM_FORK_URL ?? "https://ethereum-sepolia-rpc.publicnode.com"): Promise<Fork> {
    const local = path.join(os.homedir(), ".foundry", "bin", "anvil"), bin = process.env.ANVIL_BIN ?? (fs.existsSync(local) ? local : "anvil");
    const probe = () => fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}' });
    // a chain left over from an earlier run would carry that run's balances and assertions
    if (await probe().then(() => true, () => false)) throw new Error(`port ${port} already serves an EVM chain; stop it (an anvil of an earlier run?) or set ANVIL_PORT`);
    const proc = spawn(bin, ["--port", String(port), "--fork-url", forkUrl, "--silent"], { stdio: "ignore" });
    process.on("exit", () => proc.kill()); // also when the run ends with an error
    const f = new Fork(proc, port);
    for (let i = 0; ; i++) {
      try { await probe(); break; }
      catch (e) { if (i > 100 || proc.exitCode !== null) { proc.kill(); throw new Error(`anvil did not start (${bin}, fork of ${forkUrl}); install Foundry or set ANVIL_BIN: ${(e as Error).message}`); } await new Promise((r) => setTimeout(r, 200)); }
    }
    f.provider = new JsonRpcProvider(f.rpc, undefined, { staticNetwork: true, cacheTimeout: -1 });
    return f;
  }
  stop() { this.proc.kill(); }
  wallet(i: number) { return new Wallet(HDNodeWallet.fromPhrase(ANVIL_MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`).privateKey, this.provider); }
  async now(): Promise<number> { return (await this.provider.getBlock("latest"))!.timestamp; }
  /** Move the chain's clock forward and mine one block. */
  async advance(seconds: number) { await this.provider.send("evm_setNextBlockTimestamp", [(await this.now()) + seconds]); await this.provider.send("evm_mine", []); }
  /** Test tokens for `to` (the Sepolia test token mints for anybody). */
  async mint(to: string, amount: bigint) { await (await new Contract(SEPOLIA.bondToken, ERC20_ABI, this.wallet(0)).mint(to, amount)).wait(); }
  /** Replace UMA's vote by MockVote. Returns it; `decideLast(truthful)` decides the dispute requested last. */
  async mockVote(): Promise<Contract> {
    const a = artifact("MockVote"), deployer = this.wallet(0);
    const vote = await new ContractFactory(a.abi as never[], a.bytecode, deployer).deploy(); await vote.waitForDeployment();
    const oo = new Contract(SEPOLIA.optimisticOracleV3, ["function finder() view returns (address)", "function syncUmaParams(bytes32 identifier, address currency)", "function defaultIdentifier() view returns (bytes32)", "function cachedOracle() view returns (address)"], deployer);
    const finder = new Contract(await oo.finder(), FINDER_ABI, this.provider), owner = await finder.owner();
    await this.provider.send("anvil_impersonateAccount", [owner]); await this.provider.send("anvil_setBalance", [owner, "0x56BC75E2D63100000"]);
    await this.provider.send("eth_sendTransaction", [{ from: owner, to: await finder.getAddress(), data: finder.interface.encodeFunctionData("changeImplementationAddress", [encodeBytes32String("Oracle"), await vote.getAddress()]) }]);
    await this.provider.send("anvil_stopImpersonatingAccount", [owner]);
    await (await oo.syncUmaParams(await oo.defaultIdentifier(), SEPOLIA.bondToken)).wait();
    if ((await oo.cachedOracle()) !== (await vote.getAddress())) throw new Error("the Optimistic Oracle did not take the mock vote");
    return new Contract(await vote.getAddress(), a.abi as never[], deployer);
  }
}
