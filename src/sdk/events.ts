// Events of the Percolator core. The core logs them with sol_log_64(tag, a1, a2, a3, a4), which appears in the
// transaction logs as "Program log: 0x2, 0x100, 0x2faf080, 0x4c4b40, 0x4c4b40". Tags and fields from Layout.lean
// (EvtTag) and the log64 calls in Program.lean.
import type { PublicKey } from "@solana/web3.js";

interface Base {
  /** Index of the top-level instruction that emitted the event (compute-budget instructions included). */
  instruction: number;
}
export type CoreEvent = Base & (
  | { type: "oracle"; marketId: bigint; price: bigint; fundingSign: bigint; fundingE6: bigint }
  /** One sub-trade. A NETTED fill emits up to three: close (mode 1), hand-off (2 long, 3 short), open (0). */
  | { type: "trade"; marketId: bigint; mode: number; qty: bigint; execPrice: bigint; markPrice: bigint }
  /** `rawClose` is in raw-basis units (before the ADL index). Mode 0 closes at the mark, mode 1 is a takeover. */
  | { type: "liquidate"; marketId: bigint; mode: number; rawClose: bigint; fee: bigint; shortfall: bigint }
  | { type: "deposit"; portfolioId: bigint; amount: bigint; capitalAfter: bigint }
  | { type: "withdraw"; portfolioId: bigint; amount: bigint; capitalAfter: bigint }
  | { type: "forceClose"; marketId: bigint; qty: bigint; oiLongAfter: bigint; slot: bigint }
  | { type: "resolve"; marketId: bigint; resolvedNum: bigint; totalPosPnl: bigint }
  | { type: "sweepSurplus"; amount: bigint; surplusLeft: bigint }
  | { type: "claimReward"; marketId: bigint; amount: bigint; rewardLeft: bigint }
);

const LOG64 = /^Program log: (0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+), (0x[0-9a-f]+)$/;
const INVOKE = /^Program (\w+) invoke \[(\d+)\]$/;
const EXIT = /^Program (\w+) (success|failed)/;

function decode(instruction: number, [tag, a1, a2, a3, a4]: bigint[]): CoreEvent | null {
  const marketId = a1 >> 8n, mode = Number(a1 & 0xffn);
  switch (tag) {
    case 1n: return { instruction, type: "oracle", marketId: a1, price: a2, fundingSign: a3, fundingE6: a4 };
    case 2n: return { instruction, type: "trade", marketId, mode, qty: a2, execPrice: a3, markPrice: a4 };
    case 3n: return { instruction, type: "liquidate", marketId, mode, rawClose: a2, fee: a3, shortfall: a4 };
    case 4n: return { instruction, type: "deposit", portfolioId: a1, amount: a2, capitalAfter: a3 };
    case 5n: return { instruction, type: "withdraw", portfolioId: a1, amount: a2, capitalAfter: a3 };
    case 6n: return { instruction, type: "forceClose", marketId: a1, qty: a2, oiLongAfter: a3, slot: a4 };
    case 7n: return { instruction, type: "resolve", marketId: a1, resolvedNum: a2, totalPosPnl: a3 };
    case 8n: return { instruction, type: "sweepSurplus", amount: a1, surplusLeft: a2 };
    case 9n: return { instruction, type: "claimReward", marketId: a1, amount: a2, rewardLeft: a3 };
    default: return null;
  }
}

/** Core events in log order. Only lines logged while `core` is the executing program are read, so a log line of
 *  another program can never be taken for an event. Without `core`, any program's sol_log_64 lines count. */
export function parseCoreEvents(logs: readonly string[], core?: PublicKey): CoreEvent[] {
  const coreId = core?.toBase58(), stack: string[] = [], out: CoreEvent[] = [];
  let instruction = -1;
  for (const line of logs) {
    const inv = INVOKE.exec(line);
    if (inv) { if (inv[2] === "1") { instruction++; stack.length = 0; } stack.push(inv[1]); continue; }
    if (EXIT.test(line)) { stack.pop(); continue; }
    const m = LOG64.exec(line);
    if (!m || (coreId !== undefined && stack[stack.length - 1] !== coreId)) continue;
    const e = decode(instruction, m.slice(1).map((x) => BigInt(x)));
    if (e) out.push(e);
  }
  return out;
}
