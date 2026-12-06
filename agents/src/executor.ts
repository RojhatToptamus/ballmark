// Sends what an agent decided, with the agent's own keypair as fee payer and only signer, through the SDK's
// sendAndConfirm (simulate, sign, send, confirm by polling). Order placements and cancellations go up to 4 per
// transaction; each take group is one transaction. The faucet is the guardian's public POST /faucet. The first
// failure ends the agent's round: the next round decides again on fresh state.
import type { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ApiRequestError, type ApiClient } from "../../src/sdk/api-client.ts";
import type { ChainConfig } from "../../src/sdk/config.ts";
import { cancelOrderIxs, createTradingAccountIxs, depositIxs, fillIxs, placeOrderIxs } from "../../src/sdk/instructions.ts";
import { keypairSigner, sendAndConfirm } from "../../src/sdk/transactions.ts";
import { errorText } from "../../src/redact.ts";
import type { Action } from "./state.ts";

export interface ActionResult { action: Action; ok: boolean; signatures: string[]; error?: string; retryAfterSeconds?: number | null }

const ORDERS_PER_TRANSACTION = 4;
const isOrder = (a: Action) => a.kind === "place" || a.kind === "cancel";

export class Executor {
  private signer;
  constructor(private conn: Connection, keypair: Keypair, private cfg: ChainConfig, private accounts: { portfolio: PublicKey; book: PublicKey }, private api: ApiClient) {
    this.signer = keypairSigner(keypair);
  }
  get owner() { return this.signer.publicKey; }

  private async send(ixs: TransactionInstruction[]): Promise<string> {
    return (await sendAndConfirm(this.conn, this.signer, ixs)).signature;
  }

  private orderIxs(a: Action): TransactionInstruction[] {
    if (a.kind === "place") return placeOrderIxs(this.cfg, this.owner, this.accounts, a.order);
    if (a.kind === "cancel") return cancelOrderIxs(this.cfg, this.owner, this.accounts, a.index);
    throw new Error(`not an order action: ${a.kind}`);
  }

  /** Signatures of one non-order action. */
  private async one(a: Action): Promise<string[]> {
    switch (a.kind) {
      case "faucet": return (await this.api.faucet(this.owner.toBase58())).signatures;
      case "create-accounts": {
        const c = await createTradingAccountIxs(this.conn, this.cfg, this.owner);
        return c.ixs.length ? [await this.send(c.ixs)] : [];
      }
      case "deposit": return [await this.send(depositIxs(this.cfg, this.owner, this.accounts, a.amount))];
      case "take": {
        const sigs: string[] = [];
        for (const g of a.groups) sigs.push(await this.send((await fillIxs(this.conn, this.cfg, this.owner, this.accounts, a.side, g)).ixs));
        return sigs;
      }
      default: throw new Error(`unexpected action ${a.kind}`);
    }
  }

  async run(actions: Action[]): Promise<ActionResult[]> {
    const out: ActionResult[] = [];
    for (let i = 0; i < actions.length;) {
      const batch = isOrder(actions[i]) ? takeOrders(actions, i) : [actions[i]];
      i += batch.length;
      try {
        const sigs = isOrder(batch[0]) ? [await this.send(batch.flatMap((a) => this.orderIxs(a)))] : await this.one(batch[0]);
        out.push(...batch.map((action) => ({ action, ok: true, signatures: sigs })));
      } catch (e) {
        const retry = e instanceof ApiRequestError ? e.retryAfterSeconds : null;
        const sig = (e as { signature?: unknown }).signature;
        out.push(...batch.map((action) => ({ action, ok: false, signatures: typeof sig === "string" ? [sig] : [], error: errorText(e), retryAfterSeconds: retry })));
        break;
      }
    }
    return out;
  }
}

function takeOrders(actions: Action[], from: number): Action[] {
  const batch: Action[] = [];
  for (let i = from; i < actions.length && batch.length < ORDERS_PER_TRANSACTION && isOrder(actions[i]); i++) batch.push(actions[i]);
  return batch;
}
