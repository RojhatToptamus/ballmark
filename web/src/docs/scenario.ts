// The one worked example of the documentation. Every number comes from the SDK's copy of the core's integer
// arithmetic (src/sdk/math.ts) and the oracle's step rule, so the pages cannot drift from the programs.
// scenario.test.ts fixes the results; the same positions ran on devnet on 5 December 2026 (tests/e2e.ts).
import { E6, liquidationMarks, marginFor, notional, priceBand, spreadAmount, tradeFee } from "@ballmark/sdk/math";

/** Market parameters of the live deployment (GET /config, src/config.ts marketParams). */
export const PARAMS = {
  imBps: 10_000n,
  mmBps: 2_000n,
  minMm: 1_000_000n,
  tradeFeeBps: 20n,
  liqFeeBps: 100n,
  maxMoveBps: 300n,
  impactBps: 10_000n,
  premiumDecaySlots: 4_800n,
  maxPremWeightE6: 250_000n,
  oiCapUsdc: 25_000n * E6,
};

const Q = (n: number) => BigInt(Math.round(n * 1e6));
const mulDivCeil = (a: bigint, b: bigint, d: bigint) => (a * b + d - 1n) / d;

export const OPEN_MARK = Q(5);
export const FEE = Q(10);

export interface Trader {
  name: string;
  side: "long" | "short";
  qty: bigint;
  deposit: bigint;
  fee: bigint;
  equity: bigint;
  initialMargin: bigint;
  maintenanceMargin: bigint;
  withdrawable: bigint;
  liquidation: bigint | null;
  bankrupt: bigint | null;
}

function trader(name: string, side: "long" | "short", qty: number, deposit: number): Trader {
  const q = Q(qty), d = Q(deposit);
  const fee = tradeFee(q, OPEN_MARK, PARAMS.tradeFeeBps);
  const equity = d - fee;
  const initialMargin = marginFor(q, OPEN_MARK, PARAMS.imBps, PARAMS.minMm);
  const levels = liquidationMarks(side, q, equity, OPEN_MARK, PARAMS.mmBps);
  return {
    name, side, qty: q, deposit: d, fee, equity, initialMargin,
    maintenanceMargin: marginFor(q, OPEN_MARK, PARAMS.mmBps, PARAMS.minMm),
    withdrawable: equity - initialMargin,
    liquidation: levels.liquidation, bankrupt: levels.bankrupt,
  };
}

/** Alice, Bob and Charlie open at the auction price 5.00. */
export const TRADERS = [trader("Alice", "long", 300, 2_000), trader("Bob", "short", 200, 2_000), trader("Charlie", "short", 100, 505)];
export const [ALICE, BOB, CHARLIE] = TRADERS;

export const BAND = priceBand(OPEN_MARK, PARAMS.maxMoveBps);
export const OI_CAP_UNITS = (PARAMS.oiCapUsdc * E6) / OPEN_MARK;

/** Dan buys 40 units at the top of the band while 300 units are open (the core's updatePremiumEwma and impact fee). */
export const DAN = (() => {
  const qty = Q(40), exec = BAND.high, oiBefore = Q(300), oiAfter = oiBefore + qty;
  const spread = spreadAmount(qty, exec, OPEN_MARK);
  const fee = tradeFee(qty, OPEN_MARK, PARAMS.tradeFeeBps);
  const sampleRaw = ((exec - OPEN_MARK) * E6) / OPEN_MARK, cap = PARAMS.maxMoveBps * 100n;
  const sample = sampleRaw < cap ? sampleRaw : cap;
  const weightRaw = (qty * E6) / oiAfter, weight = weightRaw < PARAMS.maxPremWeightE6 ? weightRaw : PARAMS.maxPremWeightE6;
  const premium = (sample * weight) / E6;
  const oiValue = mulDivCeil(oiAfter, OPEN_MARK, E6);
  const impact = (mulDivCeil(oiValue, premium, E6) * PARAMS.impactBps) / 10_000n;
  // EwmaOracle crank 25 slots later: mark × premium × dt / horizon, rounded down
  const slots = 25n, move = (((OPEN_MARK * premium) / E6) * slots) / PARAMS.premiumDecaySlots;
  return { qty, exec, oiBefore, oiAfter, spread, fee, sample, weight, premium, oiValue, impact, total: spread + fee + impact, slots, move, markAfter: OPEN_MARK + move };
})();

/** The walk of a fixing: each update moves the mark toward the fee by at most floor(mark × 3%). */
export function walk(from: bigint, to: bigint): bigint[] {
  const marks = [from];
  let m = from;
  while (m !== to) {
    const max = (m * PARAMS.maxMoveBps) / 10_000n, d = to > m ? to - m : m - to, s = d < max ? d : max;
    m = to > m ? m + s : m - s;
    marks.push(m);
  }
  return marks;
}

export const WALK = walk(OPEN_MARK, FEE);

/** What the walk does to Alice, Bob and Charlie: Charlie is liquidated at the first update above Charlie's level, ADL shrinks Alice. */
export const FIXING = (() => {
  const step = WALK.findIndex((m) => m > CHARLIE.liquidation!);
  const at = WALK[step];
  const charlieLoss = (CHARLIE.qty * (at - OPEN_MARK)) / E6;
  const charlieEquityAt = CHARLIE.equity - charlieLoss;
  const charlieMmAt = marginFor(CHARLIE.qty, at, PARAMS.mmBps, PARAMS.minMm);
  const liqFee = mulDivCeil(notional(CHARLIE.qty, at), PARAMS.liqFeeBps, 10_000n);
  const aliceAfter = ALICE.qty - CHARLIE.qty; // the long side loses as many units as the short side closed
  const aliceFirst = (ALICE.qty * (at - OPEN_MARK)) / E6, aliceSecond = (aliceAfter * (FEE - at)) / E6;
  const bobLoss = (BOB.qty * (FEE - OPEN_MARK)) / E6;
  return {
    step, at, charlieLoss, charlieEquityAt, charlieMmAt, liqFee, charlieLeft: charlieEquityAt - liqFee,
    aliceAfter, aliceFirst, aliceSecond, aliceProfit: aliceFirst + aliceSecond, aliceFull: (ALICE.qty * (FEE - OPEN_MARK)) / E6,
    bobLoss, bobEquityAfter: BOB.equity - bobLoss, bobMmAfter: marginFor(BOB.qty, FEE, PARAMS.mmBps, PARAMS.minMm),
  };
})();

/** Liquidation is late (keeper off) and the mark jumps 5 → 11: tests/e2e-deficit.ts. */
export const DEFICIT = (() => {
  const mark = Q(11), aliceQty = Q(60), charlieQty = Q(40), bobQty = Q(100);
  const bobEquity = Q(505) - tradeFee(bobQty, OPEN_MARK, PARAMS.tradeFeeBps);
  const loss = (bobQty * (mark - OPEN_MARK)) / E6;
  const aliceFull = (aliceQty * (mark - OPEN_MARK)) / E6, charlieFull = (charlieQty * (mark - OPEN_MARK)) / E6;
  const alicePaid = (bobEquity * aliceFull) / (aliceFull + charlieFull), charliePaid = bobEquity - alicePaid;
  return { mark, bobEquity, loss, uncovered: loss - bobEquity, aliceFull, charlieFull, alicePaid, charliePaid };
})();
