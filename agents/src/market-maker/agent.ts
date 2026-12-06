// The test market maker's decide(): up to 4 resting bids and asks around the mark (quotes.ts), sized in notional,
// replaced only when an order is missing, filled in part, or its price is off by more than the requote threshold.
// Guards, funding, pause and stop come from the shared state machine (../state.ts).
import type { MakerConfig } from "../config.ts";
import { E6, MAX_ORACLE_AGE_SLOTS, runAgent, signedPosition, type Action, type Decision, type Memory, type Snapshot, type Strategy } from "../state.ts";
import { needsReplace, quotes, sizing, type Sizing } from "./quotes.ts";

/** The sizing in use and the notionals it was derived from: a config change of either derives it again. */
export interface MakerMemory { sizing: (Sizing & { levelNotional: bigint; inventoryCap: bigint }) | null }
export const initialMakerMemory = (): MakerMemory => ({ sizing: null });

export const makerStrategy: Strategy<MakerConfig, MakerMemory> = (s, c, m) => {
  const p = s.portfolio!, mark = s.market.markPrice;
  const levelNotional = BigInt(c.levelNotionalUsdc) * E6, inventoryCap = BigInt(c.inventoryCapUsdc) * E6;
  const prev = m.sizing && m.sizing.levelNotional === levelNotional && m.sizing.inventoryCap === inventoryCap ? m.sizing : null;
  const sz = sizing(mark, { levelNotional, inventoryCap, resizeBps: c.resizeBps }, prev);
  const r = quotes({
    phase: s.guardian!.phase, mark, band: s.market.band, oracleAgeSlots: Number(s.market.oracleAgeSlots), feedActive: s.feedActive !== false,
    activeClaim: s.guardian!.activeClaim, position: signedPosition(p), freeCollateral: p.withdrawable,
  }, { spreadBps: c.spreadBps, levels: c.levels, levelStepBps: c.levelStepBps, size: sz.size, maxPosition: sz.maxPosition,
    maxOracleAgeSlots: Number(MAX_ORACLE_AGE_SLOTS), quoteDuringAssertion: false });
  const strategy: MakerMemory = { sizing: { ...sz, levelNotional, inventoryCap } };
  if (r.stopped !== null) return { actions: s.orders.length ? [{ kind: "cancel", index: "all" }] : [], strategy, notes: [r.stopped] };
  const mine = new Map(s.orders.map((o) => [o.index, o]));
  const actions: Action[] = r.quotes.filter((q) => needsReplace(mine.get(q.index), q, c.requoteBps)).map((order) => ({ kind: "place", order }));
  // slots this round does not use (a side at its cap, less collateral, fewer levels)
  const used = new Set(r.quotes.map((q) => q.index));
  for (const i of mine.keys()) if (!used.has(i)) actions.push({ kind: "cancel", index: i });
  return { actions, strategy };
};

export const decideMaker = (s: Snapshot, c: MakerConfig, m: Memory<MakerMemory>): Decision<MakerMemory> => runAgent(s, c, m, makerStrategy);
