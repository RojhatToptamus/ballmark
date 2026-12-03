// Trade preview by simulation: the fills, the taker's fees and the account state that the chain itself produces for
// the planned transactions. Makers that cannot fill (order gone, no margin, unusable book) are dropped and the take
// is planned again without them.
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import type { ChainConfig } from "./config.ts";
import type { RestingOrder } from "./book.ts";
import { fillIxs, type FillTarget } from "./instructions.ts";
import * as L from "../percolator/index.ts";
import { planTake, type ExactClose, type PlannedFill, type TakePlan, type TakeRequest } from "./planner.ts";
import { marketView, portfolioView, type MarketView, type PortfolioView } from "./reads.ts";
import { simulate, type Simulation } from "./transactions.ts";
import { TxFailure } from "./errors.ts";
import { marginFor, notional, spreadAmount, tradeFee } from "./math.ts";

const target = (f: PlannedFill): FillTarget => ({ maker: { portfolio: f.order.portfolio, book: f.order.book }, qty: f.qty, limitPrice: f.limit, mode: f.mode });

/** Instructions of transaction `group` of the plan, built from the current account state. Send the groups in order
 *  and build each one just before sending it. */
export async function takeIxs(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, plan: TakePlan, group = 0): Promise<TransactionInstruction[]> {
  const g = plan.groups[group];
  if (!g) throw new RangeError(`the plan has ${plan.groups.length} transaction(s)`);
  return (await fillIxs(conn, cfg, owner, accounts, plan.request.side, g.map(target))).ixs;
}

export interface SimulatedFill { book: PublicKey; owner: PublicKey; portfolio: PublicKey; qty: bigint; price: bigint; markPrice: bigint }
export interface TradePreview {
  /** The plan after dropping failed makers; plan.groups are the transactions to send. */
  plan: TakePlan;
  /** A failure that is not one maker's (the taker's margin or SOL, the market state). Nothing can be sent. */
  failure: TxFailure | null;
  dropped: { book: PublicKey; owner: PublicKey; failure: TxFailure }[];
  fills: SimulatedFill[];
  filledQty: bigint;
  averagePrice: bigint | null;
  /** The worst price any planned fill may execute at (see TakeRequest.slippageBps); the same as plan.worstAcceptablePrice. */
  worstAcceptablePrice: bigint | null;
  notional: bigint;
  /** What the taker pays: trade fee, price-impact fee, and the spread to makers (negative: received from them). */
  fees: { trade: bigint; impact: bigint; spread: bigint };
  before: PortfolioView | null;
  after: PortfolioView | null;
  /** Compute units each transaction used in simulation. */
  units: number[];
  /** False when the plan needs several transactions: each was simulated on the current state, without the earlier ones. */
  exact: boolean;
}

const MAKER_ERRORS = new Set(["limitMatcher.paused", "limitMatcher.noMatchingOrder", "limitMatcher.badMarket", "invalidMatcher", "ownerMismatch", "invalidSide", "legNotFound", "invalidParams", "execPriceClamp"]);
const MARGIN_ERRORS = new Set(["insufficientMargin", "insufficientFunds"]);

/** A margin error does not say whose margin failed. It is the taker's when the taker could not afford fills 0..i
 *  even without a price-impact fee (opening fees, spread and the initial margin after the fills, at plan prices). */
function takerShort(pre: PortfolioView, mk: MarketView, side: "buy" | "sell", fills: PlannedFill[]): boolean {
  const p = mk.params, dir = side === "buy" ? 1n : -1n, abs = (x: bigint) => (x < 0n ? -x : x);
  let pos = pre.position ? (pre.position.side === "long" ? pre.position.qty : -pre.position.qty) : 0n, value = pre.equity;
  for (const f of fills) {
    const next = pos + dir * f.qty;
    // only the part that opens or grows a position pays the fee; a pure reduction does not
    const opened = pos * dir >= 0n ? f.qty : next * dir > 0n ? abs(next) : 0n;
    value -= tradeFee(opened, mk.markPrice, p.tradeFeeBps);
    const paid = side === "buy" ? f.price > mk.markPrice : f.price < mk.markPrice;
    value += (paid ? -1n : 1n) * spreadAmount(f.qty, f.price, mk.markPrice);
    pos = next;
  }
  return value < marginFor(abs(pos), mk.markPrice, p.imBps, p.minMm);
}

type Outcome = { kind: "ok"; preview: Omit<TradePreview, "plan" | "dropped"> } | { kind: "maker"; book: PublicKey; owner: PublicKey; failure: TxFailure } | { kind: "failure"; failure: TxFailure };

async function simulatePlan(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, plan: TakePlan, mk: MarketView): Promise<Outcome> {
  const side = plan.request.side, watch = [accounts.portfolio, cfg.market];
  const viewOf = (s: Simulation): PortfolioView | null => {
    const [pf, m] = s.accounts;
    return pf && m ? portfolioView(accounts.portfolio, pf, marketView(cfg.market, m, BigInt(s.slot))) : null;
  };
  let before: PortfolioView | null = null, after: PortfolioView | null = null, trade = 0n, impact = 0n, spread = 0n;
  const fills: SimulatedFill[] = [], units: number[] = [];
  if (!plan.fills.length) {
    const info = await conn.getAccountInfo(accounts.portfolio, "confirmed");
    before = after = info ? portfolioView(accounts.portfolio, info.data, mk) : null;
  }
  for (const group of plan.groups) {
    const { ixs, refreshed } = await fillIxs(conn, cfg, owner, accounts, side, group.map(target));
    const base = await simulate(conn, owner, ixs.slice(0, refreshed.length), { accounts: watch, core: cfg.percolator });
    if (base.failure) {
      const who = refreshed[base.failure.instructionIndex ?? -1], maker = group.find((f) => who && f.order.portfolio.equals(who));
      return maker ? { kind: "maker", book: maker.order.book, owner: maker.order.owner, failure: base.failure } : { kind: "failure", failure: base.failure };
    }
    const pre = viewOf(base);
    if (!pre) return { kind: "failure", failure: new TxFailure("simulation", "the taker portfolio does not exist") };
    const full = await simulate(conn, owner, ixs, { accounts: watch, core: cfg.percolator });
    if (full.failure) {
      const i = (full.failure.instructionIndex ?? -1) - refreshed.length, f = group[i], name = full.failure.codeName ?? "";
      const makers = f && (MAKER_ERRORS.has(name) || (MARGIN_ERRORS.has(name) && !takerShort(pre, mk, side, group.slice(0, i + 1))));
      return makers ? { kind: "maker", book: f.order.book, owner: f.order.owner, failure: full.failure } : { kind: "failure", failure: full.failure };
    }
    const post = viewOf(full)!;
    units.push(full.unitsConsumed);
    before ??= pre;
    after = post;
    // trade events of instruction k (the compute-budget instruction is k = 0) belong to fill k − 1 − refreshes
    let groupFee = 0n, paid = 0n, received = 0n;
    const byFill = new Map<number, SimulatedFill>();
    for (const e of full.events) {
      if (e.type !== "trade") continue;
      const f = group[e.instruction - 1 - refreshed.length];
      if (!f) continue;
      const s = byFill.get(e.instruction) ?? { book: f.order.book, owner: f.order.owner, portfolio: f.order.portfolio, qty: 0n, price: e.execPrice, markPrice: e.markPrice };
      s.qty += e.qty;
      byFill.set(e.instruction, s);
      // fee: both sides on an open (mode 0), the side that receives the position on a hand-off (2 long, 3 short)
      if (e.mode === 0 || (e.mode === 2 && side === "buy") || (e.mode === 3 && side === "sell")) groupFee += tradeFee(e.qty, e.markPrice, mk.params.tradeFeeBps);
      // spread: the buyer pays when the price is above the mark, the seller when it is below
      if (e.execPrice !== e.markPrice) {
        const amount = spreadAmount(e.qty, e.execPrice, e.markPrice);
        if ((side === "buy") === (e.execPrice > e.markPrice)) paid += amount; else received += amount;
      }
    }
    fills.push(...byFill.values());
    // equity change = −fee − impact − paid + received; the rest of the change is the impact fee
    impact += pre.equity - post.equity - groupFee - paid + received;
    trade += groupFee;
    spread += paid - received;
  }
  const filledQty = fills.reduce((s, f) => s + f.qty, 0n), value = fills.reduce((s, f) => s + f.qty * f.price, 0n);
  return { kind: "ok", preview: {
    failure: null, fills, filledQty, averagePrice: filledQty > 0n ? value / filledQty : null, worstAcceptablePrice: plan.worstAcceptablePrice,
    notional: fills.reduce((s, f) => s + notional(f.qty, f.price), 0n), fees: { trade, impact, spread },
    before, after, units, exact: plan.groups.length <= 1,
  } };
}

/** For a closing request (`reduce`): the taker's leg, and the raw basis that each maker of the book has on the other
 *  side, read in one call per 99 makers, so that the plan ends at exactly zero (planTake with `close`). null when the
 *  taker has no position. */
async function closeInput(conn: Connection, cfg: ChainConfig, accounts: { portfolio: PublicKey }, request: TakeRequest, orders: RestingOrder[], mk: MarketView): Promise<ExactClose | undefined> {
  const book = request.side === "buy" ? "ask" : "bid";
  const makers = [...new Map(orders.filter((o) => o.side === book).map((o) => [o.portfolio.toBase58(), o.portfolio])).values()];
  const keys = [accounts.portfolio, ...makers], infos: (Awaited<ReturnType<Connection["getAccountInfo"]>>)[] = [];
  for (let i = 0; i < keys.length; i += 100) infos.push(...await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), "confirmed"));
  const taker = infos[0] ? portfolioView(accounts.portfolio, infos[0].data, mk).position : null;
  if (!taker) return undefined;
  const other = taker.side === "long" ? L.SIDE.SHORT : L.SIDE.LONG, legs = new Map<string, bigint>();
  makers.forEach((m, i) => {
    const info = infos[i + 1];
    const leg = info ? L.parsePortfolio(info.data).legs.find((l) => l.market.equals(cfg.market) && l.side === other && l.rawBasis > 0n) : undefined;
    legs.set(m.toBase58(), leg?.rawBasis ?? 0n);
  });
  return { side: taker.side, rawBasis: taker.rawBasis, sides: mk, makers: legs };
}

/**
 * Plan the take on a fresh read of the market, then simulate it. A closing request (`reduce`) is planned to end at
 * exactly zero (see closeInput). When a maker's fill fails, that maker is dropped
 * and the take is planned and simulated again, at most once per maker. `orders` is the current book
 * (GET /book, orderFromWire, or fetchRestingOrders).
 */
export async function previewTake(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, request: TakeRequest, orders: RestingOrder[]): Promise<TradePreview> {
  const { context, value } = await conn.getAccountInfoAndContext(cfg.market, "confirmed");
  if (!value) throw new Error(`market account ${cfg.market.toBase58()} not found`);
  const mk = marketView(cfg.market, value.data, BigInt(context.slot));
  const market = { markPrice: mk.markPrice, band: mk.band, slot: BigInt(context.slot) };
  const dropped: TradePreview["dropped"] = [];
  const close = request.reduce ? await closeInput(conn, cfg, accounts, request, orders, mk) : undefined;
  for (;;) {
    const plan = planTake(orders, { ...request, excludeBooks: [...(request.excludeBooks ?? []), ...dropped.map((d) => d.book)] }, market, close);
    const r = await simulatePlan(conn, cfg, owner, accounts, plan, mk);
    if (r.kind === "maker") { dropped.push({ book: r.book, owner: r.owner, failure: r.failure }); continue; }
    if (r.kind === "ok") return { ...r.preview, plan, dropped, worstAcceptablePrice: plan.worstAcceptablePrice };
    return { plan, dropped, failure: r.failure, fills: [], filledQty: 0n, averagePrice: null, worstAcceptablePrice: plan.worstAcceptablePrice, notional: 0n, fees: { trade: 0n, impact: 0n, spread: 0n }, before: null, after: null, units: [], exact: false };
  }
}

/**
 * Preview closing the whole position: a fresh read of the taker's position gives the side and the core's close cap,
 * and previewTake plans it as a closing request (`reduce`), so that each fill is replayed as the core executes it
 * and the position ends at exactly zero. `opts`: a limit price, the slippage tolerance, makers to leave out.
 * For a partial close call previewTake with `reduce: true` and the quantity.
 */
export async function previewClose(conn: Connection, cfg: ChainConfig, owner: PublicKey, accounts: { portfolio: PublicKey }, orders: RestingOrder[],
  opts: Pick<TakeRequest, "limitPrice" | "slippageBps" | "excludeBooks"> = {}): Promise<TradePreview> {
  const { context, value: [pf, m] } = await conn.getMultipleAccountsInfoAndContext([accounts.portfolio, cfg.market], "confirmed");
  if (!m) throw new Error(`market account ${cfg.market.toBase58()} not found`);
  const position = pf ? portfolioView(accounts.portfolio, pf.data, marketView(cfg.market, m.data, BigInt(context.slot))).position : null;
  if (!position || position.closeQty === 0n) throw new RangeError("there is no position to close");
  return previewTake(conn, cfg, owner, accounts, { ...opts, side: position.side === "long" ? "sell" : "buy", qty: position.closeQty, reduce: true, excludeOwner: owner }, orders);
}
