// What a transaction does, read from its own instructions, for the test wallet's approval prompt: the Ballmark
// action first (deposit, withdrawal, trade, order, cancellation, account creation), then the accounts it moves funds
// between. The decoder reads the instruction data; it trusts nothing the app says about the transaction.
import type { ChainConfig } from "@ballmark/sdk";
import { PublicKey, SystemInstruction, SystemProgram, TransactionInstruction, type VersionedMessage } from "@solana/web3.js";
import { priceMillions, shortAddress, sol, units, usdc } from "../lib/format";

export interface TxSummary {
  /** The action, as the prompt's title: "Deposit 1,000.00 test USDC". */
  title: string;
  /** The approve button: "Sign deposit". */
  button: string;
  rows: { label: string; value: string }[];
}

// Instruction tags of the core (Layout.lean IxOp) and the LimitMatcher, as the vendored builders write them.
const CORE = { InitPortfolio: 5, Deposit: 6, Withdraw: 7, RefreshLeg: 10, SetPortfolioMatcher: 22, TradeWithMatcher: 23 } as const;
const BOOK = { InitBook: 0, PlaceOrder: 1, Cancel: 3, CancelAll: 4 } as const;

const u64 = (d: Uint8Array, at: number) => (d.length >= at + 8 ? new DataView(d.buffer, d.byteOffset + at, 8).getBigUint64(0, true) : null);

interface Ix { program: string; data: Uint8Array; keys: string[] }

function instructions(m: VersionedMessage): Ix[] {
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  return m.compiledInstructions.map((ix) => ({ program: keys[ix.programIdIndex], data: ix.data, keys: ix.accountKeyIndexes.map((i) => keys[i] ?? "?") }));
}

/** Null when the transaction holds no Ballmark instruction this decoder knows. */
export function describeTransaction(m: VersionedMessage, chain: ChainConfig): TxSummary | null {
  const all = instructions(m);
  const core = all.filter((i) => i.program === chain.percolator.toBase58());
  const book = all.filter((i) => i.program === chain.limitMatcher.toBase58());
  const tag = (i: Ix) => i.data[0];

  const deposit = core.find((i) => tag(i) === CORE.Deposit);
  if (deposit) {
    const amount = u64(deposit.data, 1);
    return {
      title: `Deposit ${amount === null ? "" : `${usdc(amount)} `}test USDC`,
      button: "Sign deposit",
      rows: [
        { label: "From", value: `Your wallet's test USDC, ${shortAddress(deposit.keys[3])}` },
        { label: "To", value: `Your trading account, ${shortAddress(deposit.keys[1])}` },
      ],
    };
  }
  const withdraw = core.find((i) => tag(i) === CORE.Withdraw);
  if (withdraw) {
    const amount = u64(withdraw.data, 1);
    return {
      title: `Withdraw ${amount === null ? "" : `${usdc(amount)} `}test USDC`,
      button: "Sign withdrawal",
      rows: [
        { label: "From", value: `Your trading account, ${shortAddress(withdraw.keys[1])}` },
        { label: "To", value: `Your wallet's test USDC, ${shortAddress(withdraw.keys[3])}` },
      ],
    };
  }
  const trades = core.filter((i) => tag(i) === CORE.TradeWithMatcher);
  if (trades.length) {
    let qty = 0n, worst: bigint | null = null, buy: boolean | null = null, reduce = false;
    for (const t of trades) {
      const legs = t.data[1] ?? 0;
      for (let k = 0; k < legs; k++) {
        const o = 2 + 18 * k;
        const isBuy = t.data[o + 1] === 1, max = u64(t.data, o + 2) ?? 0n, limit = u64(t.data, o + 10) ?? 0n;
        buy = isBuy;
        reduce ||= t.data[o] === 1;
        qty += max;
        worst = worst === null ? limit : isBuy ? (limit > worst ? limit : worst) : limit < worst ? limit : worst;
      }
    }
    const verb = buy ? "Buy" : "Sell";
    return {
      title: `${verb} up to ${units(qty, "floor")} units`,
      button: "Sign trade",
      rows: [
        { label: "Orders it fills", value: `${trades.length} resting ${trades.length === 1 ? "order" : "orders"}${reduce ? ", reducing your position" : ""}` },
        ...(worst !== null ? [{ label: buy ? "Highest price" : "Lowest price", value: priceMillions(worst) }] : []),
      ],
    };
  }
  const place = book.find((i) => tag(i) === BOOK.PlaceOrder);
  if (place) {
    const slot = place.data[1] ?? 0, isBuy = place.data[3] === 1, price = u64(place.data, 14), qty = u64(place.data, 30);
    return {
      title: `Place a ${isBuy ? "buy" : "sell"} order${qty === null ? "" : ` for ${units(qty, "floor")} units`}${price === null ? "" : ` at ${priceMillions(price)}`}`,
      button: "Sign order",
      rows: [{ label: "Order slot", value: `${slot + 1} of 8 in your order book. An order already in this slot is replaced.` }],
    };
  }
  const cancel = book.find((i) => tag(i) === BOOK.Cancel || tag(i) === BOOK.CancelAll);
  if (cancel) {
    const all = tag(cancel) === BOOK.CancelAll;
    return {
      title: all ? "Cancel all your orders" : `Cancel the order in slot ${(cancel.data[1] ?? 0) + 1} of 8`,
      button: "Sign cancellation",
      rows: [],
    };
  }
  if (core.some((i) => tag(i) === CORE.InitPortfolio || tag(i) === CORE.SetPortfolioMatcher) || book.some((i) => tag(i) === BOOK.InitBook)) {
    const rent = all
      .filter((i) => i.program === SystemProgram.programId.toBase58())
      .reduce((sum, i) => {
        try {
          const ix = new TransactionInstruction({ programId: SystemProgram.programId, keys: i.keys.map((k) => ({ pubkey: new PublicKey(k), isSigner: false, isWritable: false })), data: Buffer.from(i.data) });
          const type = SystemInstruction.decodeInstructionType(ix);
          if (type === "CreateWithSeed") return sum + BigInt(SystemInstruction.decodeCreateWithSeed(ix).lamports);
          if (type === "Transfer") return sum + BigInt(SystemInstruction.decodeTransfer(ix).lamports);
        } catch {
          // Not a System instruction this decoder reads.
        }
        return sum;
      }, 0n);
    return {
      title: "Create your trading account",
      button: "Sign account creation",
      rows: rent > 0n ? [{ label: "Rent", value: `${sol(rent, "ceil")} SOL from this wallet, kept in the two new accounts` }] : [],
    };
  }
  return null;
}
