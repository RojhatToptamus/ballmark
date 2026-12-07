// Values of the portfolio page that combine markets. Each market has its own trading account, and nothing here moves
// value between them: a total is a plain sum of values read from chain, and the activity of several markets is their
// indexed entries in one list.
import type { Activity } from "@ballmark/sdk/api-types";

/** The sum of the values, or null while one of them is not known. */
export function sumKnown(values: readonly (bigint | null | undefined)[]): bigint | null {
  let sum = 0n;
  for (const v of values) {
    if (v === null || v === undefined) return null;
    sum += v;
  }
  return sum;
}

/** An activity entry and the slug of the market whose history holds it. */
export interface MarketActivity { market: string; activity: Activity }

/**
 * The activity of several markets in one list, newest first: by slot, and within a slot in the order of the markets
 * and of each market's own list. Each list is newest first, as the API serves it. An entry with an id that an
 * earlier list already holds is kept once.
 */
export function mergeActivity(lists: readonly { market: string; items: readonly Activity[] }[]): MarketActivity[] {
  const seen = new Set<string>();
  const all: (MarketActivity & { list: number; index: number })[] = [];
  lists.forEach(({ market, items }, list) =>
    items.forEach((activity, index) => {
      if (seen.has(activity.id)) return;
      seen.add(activity.id);
      all.push({ market, activity, list, index });
    }),
  );
  all.sort((a, b) => b.activity.slot - a.activity.slot || a.list - b.list || a.index - b.index);
  return all.map(({ market, activity }) => ({ market, activity }));
}
