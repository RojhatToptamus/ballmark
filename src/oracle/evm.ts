// The EVM side: TransferFeeOracle (evm/src/TransferFeeOracle.sol) on top of UMA's Optimistic Oracle V3.
// Everything here can be done by anybody with an EVM account. The guardian uses it to submit assertions for
// proposals an administrator took under review, and to relay: settle on UMA, publish to Wormhole.
import { Contract, JsonRpcProvider, Wallet, getAddress, zeroPadValue, type ContractEventName, type ContractTransactionReceipt, type EventLog } from "ethers";
import type { PublicKey } from "@solana/web3.js";

export const TRANSFER_FEE_ORACLE_ABI = [
  "constructor(address oo, address wormhole, address currency, uint256 bond, uint64 liveness, uint8 consistencyLevel)",
  "function oo() view returns (address)", "function wormhole() view returns (address)", "function currency() view returns (address)",
  "function bond() view returns (uint256)", "function liveness() view returns (uint64)", "function consistencyLevel() view returns (uint8)",
  "function claims(bytes32) view returns (bytes32 market, uint64 feeUsd, uint64 assertedAt, address asserter, bool disputed, bool resolved, bool truthful, bool published)",
  "function claimText(bytes32 market, uint64 feeUsd, string player, string evidence) pure returns (bytes)",
  "function assertTransferFee(bytes32 market, uint64 feeUsd, string player, string evidence) returns (bytes32)",
  "function publish(bytes32 assertionId) payable returns (uint64)",
  "event Asserted(bytes32 indexed assertionId, bytes32 indexed market, uint64 feeUsd, uint64 assertedAt, address asserter, string player, string evidence)",
  "event Disputed(bytes32 indexed assertionId)", "event Resolved(bytes32 indexed assertionId, bool truthful)",
  "event Published(bytes32 indexed assertionId, bytes32 indexed market, uint64 sequence)",
];
export const OOV3_ABI = [
  "function settleAssertion(bytes32 assertionId)", "function disputeAssertion(bytes32 assertionId, address disputer)",
  "function getAssertion(bytes32) view returns (tuple(tuple(bool arbitrateViaEscalationManager, bool discardOracle, bool validateDisputers, address assertingCaller, address escalationManager) escalationManagerSettings, address asserter, uint64 assertionTime, bool settled, address currency, uint64 expirationTime, bool settlementResolution, bytes32 domainId, bytes32 identifier, uint256 bond, address callbackRecipient, address disputer))",
];
export const ERC20_ABI = ["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)", "function mint(address,uint256)", "function decimals() view returns (uint8)"];
export const WORMHOLE_ABI = ["function messageFee() view returns (uint256)", "event LogMessagePublished(address indexed sender, uint64 sequence, uint32 nonce, bytes payload, uint8 consistencyLevel)"];

export interface Assertion {
  assertionId: string; market: Buffer; feeUsd: bigint; assertedAt: number; asserter: string;
  disputed: boolean; resolved: boolean; truthful: boolean; published: boolean;
  /** End of the challenge period, unix seconds. */
  expiresAt: number;
}
export interface AssertedEvent { assertionId: string; feeUsd: bigint; assertedAt: number; asserter: string; player: string; evidence: string; block: number; txHash: string }

/** Blocks per log query (EVM_LOG_RANGE). Endpoints limit it: free plans allow as few as 10 blocks. A query that an
 *  endpoint refuses for its range is repeated in pieces of 10 blocks, and later queries keep that size. */
const LOG_RANGE = Number(process.env.EVM_LOG_RANGE ?? 2_000), SMALLEST_RANGE = 10;
const rangeRefused = (e: unknown) => /block range|range.*(too large|exceed|limit)|limited to .*blocks|query returned more than/i.test(`${(e as Error).message} ${JSON.stringify((e as { info?: unknown }).info ?? "")}`);
const hex32 = (k: PublicKey) => `0x${k.toBuffer().toString("hex")}`;

/** Collects the fees (gas used × price, in wei) of the EVM transactions a call sends, read from their receipts. */
export interface FeeMeter { wei: bigint }

export class EvmOracle {
  readonly provider: JsonRpcProvider; readonly wallet: Wallet; readonly address: string;
  /** Blocks per log query; shrinks to 10 once the endpoint refuses a larger range. */
  logRange = LOG_RANGE;
  private c: Contract; private parts: Promise<{ oo: Contract; token: Contract; wormhole: Contract; bond: bigint; liveness: number }> | null = null;
  constructor(rpc: string, address: string, privateKey: string) {
    // no response cache: a nonce read right after a mined transaction must be the new one
    this.provider = new JsonRpcProvider(rpc, undefined, { staticNetwork: true, cacheTimeout: -1 });
    this.wallet = new Wallet(privateKey, this.provider);
    this.address = getAddress(address);
    this.c = new Contract(this.address, TRANSFER_FEE_ORACLE_ABI, this.wallet);
  }
  /** The Wormhole emitter address of the contract: its EVM address, left-padded to 32 bytes. */
  get emitter(): Buffer { return Buffer.from(zeroPadValue(this.address, 32).slice(2), "hex"); }
  /** The contracts and constants fixed at deployment, read once. */
  info() {
    return (this.parts ??= (async () => {
      const [oo, token, wormhole, bond, liveness] = await Promise.all([this.c.oo(), this.c.currency(), this.c.wormhole(), this.c.bond(), this.c.liveness()]);
      return { oo: new Contract(oo, OOV3_ABI, this.wallet), token: new Contract(token, ERC20_ABI, this.wallet), wormhole: new Contract(wormhole, WORMHOLE_ABI, this.wallet), bond: bond as bigint, liveness: Number(liveness) };
    })().catch((e) => { this.parts = null; throw e; }));
  }
  /** Sends of each EVM account in this process, one at a time: the markets' relays share one account, and two sends at
   *  once would be given the same nonce. */
  private static sending = new Map<string, Promise<unknown>>();
  /** Send a transaction after this account's earlier sends and wait until it is mined. */
  private mined(send: () => Promise<{ wait(): Promise<ContractTransactionReceipt | null> }>, meter?: FeeMeter): Promise<ContractTransactionReceipt> {
    const key = this.wallet.address;
    const next = (EvmOracle.sending.get(key) ?? Promise.resolve()).then(async () => {
      const rc = await (await send()).wait();
      if (rc && meter) meter.wei += rc.fee; // a mined transaction pays its fee also when it reverts
      if (!rc || rc.status !== 1) throw new Error("the EVM transaction failed");
      return rc;
    });
    EvmOracle.sending.set(key, next.catch(() => {}));
    return next;
  }
  /** Step 1: assert a fee and post the bond from this wallet. */
  async assert(market: PublicKey, feeUsd: bigint, player: string, evidence: string, meter?: FeeMeter): Promise<AssertedEvent> {
    const { token, bond } = await this.info();
    const have = (await token.balanceOf(this.wallet.address)) as bigint;
    if (have < bond) throw new Error(`the EVM account ${this.wallet.address} holds ${have} of the bond token; the bond is ${bond}`);
    if (((await token.allowance(this.wallet.address, this.address)) as bigint) < bond) await this.mined(() => token.approve(this.address, bond), meter);
    const rc = await this.mined(() => this.c.assertTransferFee(hex32(market), feeUsd, player, evidence), meter);
    const ev = rc.logs.map((l) => { try { return this.c.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === "Asserted");
    if (!ev) throw new Error("the assertion transaction has no Asserted event");
    return { assertionId: ev.args.assertionId, feeUsd: ev.args.feeUsd, assertedAt: Number(ev.args.assertedAt), asserter: ev.args.asserter, player: ev.args.player, evidence: ev.args.evidence, block: rc.blockNumber, txHash: rc.hash };
  }
  async assertion(assertionId: string): Promise<Assertion | null> {
    const { oo } = await this.info();
    const c = await this.c.claims(assertionId);
    if (c.asserter === "0x0000000000000000000000000000000000000000") return null;
    const a = await oo.getAssertion(assertionId);
    return { assertionId, market: Buffer.from((c.market as string).slice(2), "hex"), feeUsd: c.feeUsd, assertedAt: Number(c.assertedAt), asserter: c.asserter,
      disputed: c.disputed, resolved: c.resolved, truthful: c.truthful, published: c.published, expiresAt: Number(a.expirationTime) };
  }
  /** Step 3: settle on UMA when UMA allows it (the challenge period is over, or the vote on a dispute is in).
   *  Returns whether a settlement was sent. */
  async settle(assertionId: string, meter?: FeeMeter): Promise<boolean> {
    const { oo } = await this.info();
    try { await oo.settleAssertion.staticCall(assertionId); } catch { return false; }
    await this.mined(() => oo.settleAssertion(assertionId), meter);
    return true;
  }
  /** Step 4: publish the verified fee as a Wormhole message. Returns its sequence number. */
  async publish(assertionId: string, meter?: FeeMeter): Promise<bigint> {
    const { wormhole } = await this.info();
    const fee = (await wormhole.messageFee()) as bigint;
    const rc = await this.mined(() => this.c.publish(assertionId, { value: fee }), meter);
    if (meter) meter.wei += fee; // Wormhole's message fee (0 today) is spent too
    const ev = rc.logs.map((l) => { try { return this.c.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === "Published");
    return ev!.args.sequence as bigint;
  }
  /** Sequence of the message somebody published for this assertion, or null. */
  async publishedSequence(assertionId: string, fromBlock: number): Promise<bigint | null> {
    const head = await this.provider.getBlockNumber();
    const logs = await this.logs(this.c.filters.Published(assertionId), fromBlock, head, true);
    return logs.length ? (logs[0].args.sequence as bigint) : null;
  }
  /** Assertions for `market` in blocks `from`..`to`, whoever made them. */
  async asserted(market: PublicKey, from: number, to: number): Promise<AssertedEvent[]> {
    const logs = await this.logs(this.c.filters.Asserted(null, hex32(market)), from, to);
    return logs.map((l) => ({ assertionId: l.args.assertionId, feeUsd: l.args.feeUsd, assertedAt: Number(l.args.assertedAt), asserter: l.args.asserter, player: l.args.player, evidence: l.args.evidence, block: l.blockNumber, txHash: l.transactionHash }));
  }
  /** Event logs from `from` to `to`, in pieces the endpoint accepts. `first`: stop at the first piece with a log. */
  private async logs(filter: ContractEventName, from: number, to: number, first = false): Promise<EventLog[]> {
    const out: EventLog[] = [];
    for (let at = from; at <= to;) {
      const end = Math.min(at + this.logRange - 1, to);
      let got: EventLog[];
      try { got = (await this.c.queryFilter(filter, at, end)) as EventLog[]; }
      catch (e) { if (this.logRange > SMALLEST_RANGE && rangeRefused(e)) { this.logRange = SMALLEST_RANGE; continue; } throw e; }
      out.push(...got);
      if (first && out.length) break;
      at = end + 1;
    }
    return out;
  }
  /** Anybody with the bond: dispute an assertion on UMA. Used by tests and the test script. */
  async dispute(assertionId: string): Promise<string> {
    const { oo, token, bond } = await this.info(), ooAddr = await oo.getAddress();
    if (((await token.allowance(this.wallet.address, ooAddr)) as bigint) < bond) await this.mined(() => token.approve(ooAddr, bond));
    return (await this.mined(() => oo.disputeAssertion(assertionId, this.wallet.address))).hash;
  }
}
