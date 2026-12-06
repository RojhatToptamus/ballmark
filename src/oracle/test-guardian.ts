// TEST ONLY. A Wormhole "guardian set" of one key that everybody knows, for a local validator: tests sign Wormhole
// messages themselves, and the real Wormhole core program (loaded by scripts/localnet.sh) verifies them. Public
// clusters have the real guardian set; a message signed here is refused there.
import crypto from "crypto";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { Contract, SigningKey, computeAddress, id, keccak256, zeroPadValue, type EventLog, type Provider } from "ethers";
import type { Chain } from "../chain.ts";
import type { Deployment } from "../deployment.ts";
import { deliverFee } from "./deliver.ts";
import { WORMHOLE_ABI } from "./evm.ts";
import { encodeFeePayload } from "./programs.ts";
import { bridgeAddress, guardianSetAddress, vaaBody, type Vaa, type VaaSource } from "./wormhole.ts";

type Body = Pick<Vaa, "timestamp" | "nonce" | "emitterChain" | "emitterAddress" | "sequence" | "consistencyLevel" | "payload">;

export class TestGuardian implements VaaSource {
  private key = new SigningKey(id("ballmark local test guardian"));
  /** `evm`: a local EVM chain whose Wormhole core contract this guardian observes (the end-to-end run on anvil), and
   *  the first block to search: on a fork, a block before the fork is answered by the upstream endpoint, and endpoints
   *  limit the block range of eth_getLogs (some to 10 blocks). Pass the block where the emitter was deployed. */
  constructor(private evm?: { provider: Provider; wormhole: string; fromBlock: number }) {}
  get address(): Buffer { return Buffer.from(computeAddress(this.key).slice(2), "hex"); }
  /** The signed message in Wormhole's wire format (guardian set 0, one signature). */
  sign(b: Body): Buffer {
    const body = vaaBody(b), s = this.key.sign(keccak256(keccak256(body)));
    const head = Buffer.from([1, 0, 0, 0, 0, 1, 0]); // version, guardian set index (u32), signature count, guardian index
    return Buffer.concat([head, Buffer.from(s.r.slice(2), "hex"), Buffer.from(s.s.slice(2), "hex"), Buffer.from([s.yParity]), body]);
  }
  /** Initialize the Wormhole core program of a local validator with this guardian, once. */
  async init(chain: Chain, wormhole: PublicKey) {
    const bridge = bridgeAddress(wormhole);
    if (await chain.conn.getAccountInfo(bridge, "confirmed")) return;
    if (!(await chain.conn.getAccountInfo(wormhole, "confirmed"))?.executable)
      throw new Error(`the Wormhole core program ${wormhole.toBase58()} is not loaded; run "bash scripts/install-wormhole.sh" and start the validator with "pnpm localnet"`);
    // on a fresh local validator the payer has no SOL yet (bootstrap, which funds it, runs after this)
    if ((await chain.conn.getBalance(chain.payer.publicKey, "confirmed")) < LAMPORTS_PER_SOL) await chain.airdrop(chain.payer.publicKey, BigInt(100 * LAMPORTS_PER_SOL));
    const d = Buffer.alloc(37); // Initialize: guardian set expiry (u32), message fee (u64), guardian addresses
    d.writeUInt32LE(86_400, 1); d.writeUInt32LE(1, 13); this.address.copy(d, 17);
    const acc = (pubkey: PublicKey, isWritable: boolean, isSigner = false) => ({ pubkey, isWritable, isSigner });
    await chain.send("test: Wormhole core Initialize (test guardian)", [new TransactionInstruction({ programId: wormhole, data: d, keys: [
      acc(bridge, true), acc(guardianSetAddress(wormhole, 0), true), acc(PublicKey.findProgramAddressSync([Buffer.from("fee_collector")], wormhole)[0], true),
      acc(chain.payer.publicKey, true, true), acc(SYSVAR_CLOCK_PUBKEY, false), acc(SYSVAR_RENT_PUBKEY, false), acc(SystemProgram.programId, false) ] })]);
  }
  /** As the guardians do: sign the message that `emitter` published on the EVM chain with this sequence number. */
  async fetch(emitterChain: number, emitterAddress: Buffer, sequence: bigint): Promise<Buffer | null> {
    if (!this.evm) throw new Error("this test guardian observes no EVM chain");
    const core = new Contract(this.evm.wormhole, WORMHOLE_ABI, this.evm.provider);
    const head = await this.evm.provider.getBlockNumber();
    const logs = (await core.queryFilter(core.filters.LogMessagePublished(`0x${emitterAddress.subarray(12).toString("hex")}`), this.evm.fromBlock, head)) as EventLog[];
    const log = logs.find((l) => l.args.sequence === sequence);
    if (!log) return null;
    const block = await log.getBlock();
    return this.sign({ timestamp: block.timestamp, nonce: Number(log.args.nonce), emitterChain, emitterAddress, sequence, consistencyLevel: Number(log.args.consistencyLevel), payload: Buffer.from((log.args.payload as string).slice(2), "hex") });
  }
}

let sequence = BigInt(Date.now()), lastAssertedAt = 0n;
/** Local validator: put a verified transfer fee into the market's feed, as the relay would after UMA and Wormhole.
 *  The message is signed by the test guardian and verified by the Wormhole core program. Returns the assertion id
 *  in the message (random: no assertion exists anywhere). */
export async function deliverTestFee(chain: Chain, d: Deployment, feeUsd: bigint, o: { assertedAt?: bigint } = {}): Promise<string> {
  if (!d.oracle) throw new Error("this market has no on-chain oracle");
  const guardian = new TestGuardian(), assertionId = `0x${crypto.randomBytes(32).toString("hex")}`;
  await guardian.init(chain, d.oracle.wormhole);
  // the feed applies fees in the order of their assertion times: a later call must carry a later time
  const clock = BigInt(Math.floor(Date.now() / 1000)), assertedAt = o.assertedAt ?? (clock > lastAssertedAt ? clock : lastAssertedAt + 1n);
  lastAssertedAt = assertedAt;
  const vaa = guardian.sign({ timestamp: Number(assertedAt), nonce: 0, emitterChain: d.oracle.emitterChain, emitterAddress: Buffer.from(d.oracle.emitterAddress, "hex"), sequence: sequence++, consistencyLevel: 200,
    payload: encodeFeePayload({ market: d.market, feeUsd, assertedAt, assertionId }) });
  const r = await deliverFee(chain, d.oracle, vaa);
  if (r !== "applied") throw new Error("the feed holds a newer fee");
  return assertionId;
}
export const evmAddress32 = (address: string) => Buffer.from(zeroPadValue(address, 32).slice(2), "hex");
