// What every agent shares, as pure functions: the snapshot it decides on, the actions it can ask for, the state
// machine (running, blocked, paused, stopped), the guards that block it, the daily loss budget, and funding from the
// public faucet. An agent's decide() runs its strategy only while it is running (runAgent below).
import type { PublicKey } from "@solana/web3.js";
import type { FillTarget, OrderInput } from "../../src/sdk/instructions.ts";
import type { MarketView, OwnOrder, PortfolioView } from "../../src/sdk/reads.ts";
import type { RestingOrder } from "../../src/sdk/book.ts";
import type { MarketPhase } from "../../src/sdk/api-types.ts";
import { planClose, type TakePlan } from "../../src/sdk/planner.ts";
import { ORDER_FLAG } from "../../src/sdk/index.ts";

export const E6 = 1_000_000n;
export const LAMPORTS_PER_SOL = 1_000_000_000n;
/** Below this the agent is blocked: it keeps enough SOL to cancel its orders. */
export const MIN_SOL_LAMPORTS = 5_000_000n;
/** Below this the agent asks the faucet (the faucet gives SOL once per wallet). */
export const LOW_SOL_LAMPORTS = 10_000_000n;
/** Rent of a portfolio (976 bytes) and a book (896 bytes) plus fees: what creating the trading accounts needs. */
export const ACCOUNTS_LAMPORTS = 14_900_000n;
export const MAX_ORACLE_AGE_SLOTS = 600n;

/** Everything one agent decides on, read once per round. */
export interface Snapshot {
  /** Milliseconds since the epoch. */
  now: number;
  wallet: PublicKey;
  market: MarketView;
  /** Null until the portfolio exists. */
  portfolio: PortfolioView | null;
  /** The portfolio and the book exist and are bound. */
  accountsReady: boolean;
  /** The agent's own resting orders in this market. */
  orders: OwnOrder[];
  walletUsdc: bigint;
  lamports: bigint;
  /** GET /state of the guardian; null when it does not answer. */
  guardian: { phase: MarketPhase; activeClaim: boolean } | null;
  /** The market's feed holds a fee that the mark has not reached (a walk); null when the feed could not be read. */
  feedActive: boolean | null;
  /** Every live resting order of the market (GET /book), all makers. */
  book: RestingOrder[];
  faucetEnabled: boolean;
}

export type Action =
  | { kind: "faucet" }
  | { kind: "create-accounts" }
  | { kind: "deposit"; amount: bigint }
  | { kind: "place"; order: OrderInput }
  | { kind: "cancel"; index: number | "all" }
  /** Fills against resting orders, one transaction per group. */
  | { kind: "take"; side: "buy" | "sell"; reduce: boolean; groups: FillTarget[][]; qty: bigint; notional: bigint };

// the wire names of the control API (src/sdk/agents-api.ts)
export type { AgentOperator as Operator, AgentState } from "../../src/sdk/agents-api.ts";
import type { AgentOperator as Operator, AgentState } from "../../src/sdk/agents-api.ts";

/** Equity + pending profit at first start and at 00:00 UTC (or the first round of the day), raised by the agent's own
 *  deposits so that a deposit is not counted as profit. */
export interface Accounting { day: string | null; dayStartValue: bigint | null; firstValue: bigint | null }

export interface Memory<S> {
  operator: Operator;
  state: AgentState;
  blockedReason: string | null;
  acct: Accounting;
  /** No faucet request before this time (ms): the faucet's cooldown. */
  faucetNextAt: number;
  /** The faucet was asked once since this process started. */
  startFaucetDone: boolean;
  strategy: S;
}

export interface Decision<S> { actions: Action[]; memory: Memory<S>; blocked?: string; notes?: string[] }
export type Strategy<C, S> = (s: Snapshot, c: C, m: S) => { actions: Action[]; strategy: S; notes?: string[] };

/** A new agent's memory. The activity bots start paused until the operator resumes them; the maker starts active. */
export const initialMemory = <S>(strategy: S, operator: Operator = "active"): Memory<S> => ({
  operator, state: stateOf(operator, null), blockedReason: null, acct: { day: null, dayStartValue: null, firstValue: null },
  faucetNextAt: 0, startFaucetDone: false, strategy,
});

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Equity + pending profit, the value the loss budget and the P&L compare; null without a portfolio. */
export const valueOf = (p: PortfolioView | null) => (p ? p.equity + (p.position?.pendingProfit ?? 0n) : null);
export const signedPosition = (p: PortfolioView | null) => (p?.position ? (p.position.side === "long" ? p.position.qty : -p.position.qty) : 0n);

/** Records the first value, and the value at the start of each UTC day. A new day resets the budget by itself. */
export function roll(a: Accounting, value: bigint | null, now: number): Accounting {
  if (value === null) return a;
  const day = utcDay(now);
  return { day, firstValue: a.firstValue ?? value, dayStartValue: a.day === day && a.dayStartValue !== null ? a.dayStartValue : value };
}
export const deposited = (a: Accounting, amount: bigint): Accounting => ({
  ...a, dayStartValue: a.dayStartValue === null ? null : a.dayStartValue + amount, firstValue: a.firstValue === null ? null : a.firstValue + amount,
});

const usdc = (v: bigint) => `${v / E6}`;

/** Why the agent may not trade now, or null. The order is the order of the checks. */
export function guard(s: Snapshot, a: Accounting, dailyLossUsdc: number): string | null {
  if (!s.accountsReady || !s.portfolio) return "no trading account yet";
  if (!s.guardian) return "the guardian API does not answer";
  if (s.guardian.phase !== "OPEN") return `the market phase is ${s.guardian.phase}`;
  if (s.guardian.activeClaim) return "a transfer claim is active";
  if (s.feedActive === null) return "the market's feed account could not be read";
  if (s.feedActive) return "the feed is active (the mark walks to a fixing)";
  if (s.market.oracleAgeSlots > MAX_ORACLE_AGE_SLOTS) return `the oracle is older than ${MAX_ORACLE_AGE_SLOTS} slots (${s.market.oracleAgeSlots})`;
  if (s.lamports < MIN_SOL_LAMPORTS) return "SOL below 0.005";
  const value = valueOf(s.portfolio);
  const loss = value !== null && a.dayStartValue !== null ? a.dayStartValue - value : 0n;
  if (loss >= BigInt(dailyLossUsdc) * E6) return `the daily loss budget is used (${usdc(loss)} of ${dailyLossUsdc} test USDC since 00:00 UTC)`;
  return null;
}

/** Why an agent is not expected to act now (null: it is expected to): the market is not trading normally, or the
 *  operator paused or stopped it. Used by GET /health; `oracleAgeSlots` null when no snapshot was read yet. */
export function notExpectedReason(g: Snapshot["guardian"], feedActive: boolean | null, oracleAgeSlots: bigint | null, operator: Operator): string | null {
  if (operator !== "active") return `the operator ${operator} the agent`;
  if (oracleAgeSlots === null) return "no round has completed yet";
  if (!g) return "the guardian API does not answer";
  if (g.phase !== "OPEN") return `the market phase is ${g.phase}`;
  if (g.activeClaim) return "a transfer claim is active";
  if (feedActive !== false) return feedActive === null ? "the market's feed account could not be read" : "the feed is active (the mark walks to a fixing)";
  if (oracleAgeSlots > MAX_ORACLE_AGE_SLOTS) return `the oracle is older than ${MAX_ORACLE_AGE_SLOTS} slots`;
  return null;
}

export const stateOf = (operator: Operator, blocked: string | null): AgentState =>
  operator === "stopped" ? "stopped" : operator === "paused" ? "paused" : blocked ? "blocked" : "running";

/** The next funding step, or null: ask the faucet (once at start, then while SOL or collateral is low, respecting its
 *  cooldown), create the trading accounts, deposit the wallet's test USDC. One step per round. */
export function funding(s: Snapshot, m: Memory<unknown>, targetUsdc: number): Action | null {
  const held = (s.portfolio?.equity ?? 0n) + s.walletUsdc;
  const low = s.lamports < LOW_SOL_LAMPORTS || held < BigInt(targetUsdc) * E6;
  if (s.faucetEnabled && s.now >= m.faucetNextAt && (!m.startFaucetDone || low)) return { kind: "faucet" };
  if (!s.accountsReady) return s.lamports >= ACCOUNTS_LAMPORTS ? { kind: "create-accounts" } : null;
  if (s.walletUsdc > 0n) return { kind: "deposit", amount: s.walletUsdc };
  return null;
}

/** Reduce trades that close the position against other makers' resting orders, within `withinBps` of the mark (null:
 *  anywhere in the trade band); null when flat or when no order can take the close. */
export function closeAction(s: Snapshot, withinBps: number | null): Action | null {
  const pos = s.portfolio?.position;
  if (!pos) return null;
  const mark = s.market.markPrice, w = withinBps === null ? null : BigInt(withinBps);
  const limitPrice = w === null ? undefined : pos.side === "long" ? (mark * (10_000n - w)) / 10_000n : (mark * (10_000n + w)) / 10_000n;
  const plan = planClose(s.book, pos, s.market, { excludeOwner: s.wallet, limitPrice });
  return takeFrom(plan, true);
}

/** The take action of a plan; null when nothing fills. */
export function takeFrom(plan: TakePlan, reduce: boolean): Action | null {
  if (plan.filledQty === 0n) return null;
  return { kind: "take", side: plan.request.side, reduce, qty: plan.filledQty, notional: plan.notional,
    groups: plan.groups.map((g) => g.map((f) => ({ maker: { portfolio: f.order.portfolio, book: f.order.book }, qty: f.qty, limitPrice: f.limit, mode: f.mode }))) };
}

const cancelAll = (s: Snapshot): Action[] => (s.orders.length ? [{ kind: "cancel", index: "all" }] : []);

/** On a retired market nobody opens new positions, so a holder can close only against somebody who reduces too. An
 *  agent that holds a position there rests one reduce-only order at the mark on the side that closes it (a short bids,
 *  a long asks), and holders on the other side close against it until the agent is flat. A reduce-only order fills
 *  only against a taker who reduces as well, so it never opens a position. */
export const EXIT_REQUOTE_BPS = 25n;
export function exitOrder(s: Snapshot): Action[] {
  const pos = s.portfolio?.position, mark = s.market.markPrice;
  if (!pos || pos.closeQty <= 0n || mark <= 0n) return cancelAll(s);
  const side = pos.side === "long" ? "ask" : "bid", have = s.orders.find((o) => o.index === 0);
  const off = have ? (have.price > mark ? have.price - mark : mark - have.price) : 0n;
  const keep = have && s.orders.length === 1 && have.side === side && (have.flags & ORDER_FLAG.REDUCE_ONLY) !== 0
    && have.qty <= pos.closeQty && off * 10_000n <= mark * EXIT_REQUOTE_BPS;
  return keep ? [] : [...cancelAll(s), { kind: "place", order: { index: 0, side, price: mark, qty: pos.closeQty, flags: ORDER_FLAG.REDUCE_ONLY } }];
}

/**
 * The state machine around a strategy. Funding runs while the agent is running or blocked. Blocked and paused cancel
 * the orders and keep the position (on a retired market a blocked agent rests its exit order instead, exitOrder);
 * stopped cancels and closes the position with reduce trades until flat. Only a running agent runs its strategy.
 */
export function runAgent<C extends { dailyLossUsdc: number; collateralTargetUsdc: number }, S>(s: Snapshot, c: C, m: Memory<S>, strategy: Strategy<C, S>): Decision<S> {
  const acct = roll(m.acct, valueOf(s.portfolio), s.now);
  const blockedReason = guard(s, acct, c.dailyLossUsdc);
  const state = stateOf(m.operator, blockedReason);
  const base: Memory<S> = { ...m, acct, state, blockedReason: state === "blocked" ? blockedReason : null };
  const out = (actions: Action[], memory = base, notes?: string[]): Decision<S> =>
    ({ actions, memory, ...(state === "blocked" && blockedReason ? { blocked: blockedReason } : {}), ...(notes ? { notes } : {}) });

  if (state === "paused") return out(cancelAll(s));
  if (state === "stopped") {
    const close = closeAction(s, null);
    return out([...cancelAll(s), ...(close ? [close] : [])], base, s.portfolio?.position && !close ? ["stopped: no resting order to close the position against yet"] : undefined);
  }
  const fund = funding(s, m, c.collateralTargetUsdc);
  if (state === "blocked" && s.guardian?.phase === "RETIRED")
    return out([...exitOrder(s), ...(fund ? [fund] : [])], base, s.portfolio?.position ? ["retired market: a reduce-only order at the mark lets holders close"] : undefined);
  if (state === "blocked") return out([...cancelAll(s), ...(fund ? [fund] : [])]);
  if (fund) return out([fund]);
  const r = strategy(s, c, m.strategy);
  return out(r.actions, { ...base, strategy: r.strategy }, r.notes);
}

/** Memory after an action ended: the faucet's cooldown, deposits raise the P&L baselines. `cooldownSeconds` is the
 *  faucet's (GET /config) and `retryAfterSeconds` the wait a refused request named. */
export function afterAction<S>(m: Memory<S>, a: Action, ok: boolean, now: number, faucet: { cooldownSeconds: number; retryAfterSeconds?: number | null }): Memory<S> {
  if (a.kind === "faucet") {
    const wait = ok ? faucet.cooldownSeconds : faucet.retryAfterSeconds ?? 300;
    return { ...m, startFaucetDone: true, faucetNextAt: now + wait * 1000 };
  }
  if (a.kind === "deposit" && ok) return { ...m, acct: deposited(m.acct, a.amount) };
  return m;
}

/** One line for logs and the control API. */
export function describe(a: Action): string {
  const amt = (v: bigint) => `${v / E6}.${(v % E6).toString().padStart(6, "0")}`;
  switch (a.kind) {
    case "faucet": return "faucet request";
    case "create-accounts": return "create portfolio and book";
    case "deposit": return `deposit ${amt(a.amount)} test USDC`;
    case "place": return `${a.order.side} ${amt(a.order.qty)} @ ${amt(a.order.price)} (slot ${a.order.index})`;
    case "cancel": return a.index === "all" ? "cancel all orders" : `cancel slot ${a.index}`;
    case "take": return `${a.reduce ? "close: " : ""}${a.side} ${amt(a.qty)} units, notional ${amt(a.notional)} test USDC`;
  }
}
