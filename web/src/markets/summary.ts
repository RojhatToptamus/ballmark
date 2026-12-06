// Values of the markets index derived from a MarketSummary, with the coverage rules of DESIGN.md 11.3. A value the
// index does not cover is null with the reason; nothing is estimated.
import type { MarketPhase } from "@ballmark/sdk/api-types";
import { absolute, duration } from "../lib/format";
import type { MarketSummary } from "@ballmark/sdk/api-types";

export type Covered<T> = { ok: true; value: T; note: string | null } | { ok: false; reason: string };

const DAY = 86_400;

/** The 24 h change of the mark as an E6 ratio: against the mark 24 h ago, or against the opening price when the market opened within the last 24 h. */
export function change24h(m: MarketSummary, nowSec: number): Covered<bigint> {
  const mark = BigInt(m.markPrice);
  if (m.phase === "PRE_OPENING") return { ok: false, reason: "The market is waiting for its opening auction." };
  if (m.mark24hAgo !== null) {
    const ref = BigInt(m.mark24hAgo);
    return ref > 0n ? { ok: true, value: ((mark - ref) * 1_000_000n) / ref, note: null } : { ok: false, reason: "The mark 24 hours ago is zero." };
  }
  if (m.opening && m.opening.blockTime > nowSec - DAY) {
    const ref = BigInt(m.opening.price);
    if (ref > 0n) return { ok: true, value: ((mark - ref) * 1_000_000n) / ref, note: `Since the opening at ${absolute(m.opening.blockTime * 1000, nowSec * 1000)}, less than 24 hours ago.` };
  }
  return { ok: false, reason: coverageReason(m, nowSec) };
}

/** Test-USDC volume of the last 24 hours, from indexed trades: fills with at least one user. Fills between the
 *  operator's own accounts (simulated activity, `simulated24h`) are left out and named in the note. */
export function volume24h(m: MarketSummary, nowSec: number): Covered<bigint> {
  if (m.volume24hUsdc === null) return { ok: false, reason: m.phase === "PRE_OPENING" ? "The market is waiting for its opening auction." : coverageReason(m, nowSec) };
  const sim = m.simulated24h ?? null, total = BigInt(m.volume24hUsdc);
  const trades = m.trades24h === null ? null : m.trades24h - (sim?.trades ?? 0);
  const count = trades === null ? null : `${trades} ${trades === 1 ? "trade" : "trades"} with users in the last 24 hours.`;
  if (!sim || sim.trades === 0) return { ok: true, value: total, note: count };
  const simulated = BigInt(sim.volumeUsdc), users = total > simulated ? total - simulated : 0n;
  return { ok: true, value: users, note: `${count ?? ""} Not counted: ${sim.trades} ${sim.trades === 1 ? "fill" : "fills"} of simulated activity between the operator's test accounts.`.trim() };
}

function coverageReason(m: MarketSummary, nowSec: number): string {
  if (m.indexedSince === null) return "The indexed history does not cover the last 24 hours.";
  return `Indexed history covers ${duration(Math.max(0, nowSec - m.indexedSince), "floor")}, less than 24 hours.`;
}

/** Value of open interest at the mark, in test-USDC E6. */
export const oiValue = (m: MarketSummary) => (BigInt(m.oiLong) * BigInt(m.markPrice)) / 1_000_000n;

export const PHASE_LABEL: Record<MarketPhase, string> = {
  PRE_OPENING: "Opening auction",
  OPEN: "Open",
  FIXING_UNDER_REVIEW: "Transfer fixing", // not emitted since the on-chain oracle; reads as the walk
  FIXING_APPROVED: "Transfer fixing",
  FIXING_CARRYING: "Transfer fixing",
  DEFICIT: "Deficit",
  WIND_DOWN: "Wind-down",
  RESOLVED: "Closed",
  TOMBSTONED: "Closed",
  RETIRED: "Retired",
};

export type SortKey = "name" | "mark" | "change" | "oi" | "volume";
export type SortDir = "asc" | "desc";

/** Sorts a copy. Rows without a covered value go last in either direction. */
export function sortMarkets(rows: MarketSummary[], key: SortKey, dir: SortDir, nowSec: number): MarketSummary[] {
  const value = (m: MarketSummary): bigint | string | null => {
    switch (key) {
      case "name": return m.player.name.toLocaleLowerCase("en");
      case "mark": return BigInt(m.markPrice);
      case "change": { const c = change24h(m, nowSec); return c.ok ? c.value : null; }
      case "oi": return oiValue(m);
      case "volume": { const v = volume24h(m, nowSec); return v.ok ? v.value : null; }
    }
  };
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (dir === "asc" ? c : -c) || a.id.localeCompare(b.id);
  });
}

/** Case- and accent-insensitive match on the player, the club and the position. */
export function matches(m: MarketSummary, query: string): boolean {
  const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("en");
  const q = fold(query.trim());
  if (!q) return true;
  return [m.player.name, m.player.club ?? "", m.player.position ?? ""].some((f) => fold(f).includes(q));
}
