// Several instructions of the same kind in one transaction: one fee instead of one per item. A transaction succeeds or
// fails as a whole. Preflight rejects a failing one before it costs a fee, so a failed group is sent again one item at
// a time, and only the items that fail alone are reported as failed.

/** Send `items` in groups of at most `size` with `send`. When a group fails with an error that `expected` accepts, its
 *  items are sent one by one; any other error is thrown. Order is kept. */
export async function inGroups<T>(items: T[], size: number, send: (group: T[]) => Promise<void>, expected: (e: unknown) => boolean): Promise<{ done: T[]; failed: T[] }> {
  const done: T[] = [], failed: T[] = [], n = Math.max(1, Math.floor(size));
  const one = async (x: T) => {
    try { await send([x]); done.push(x); }
    catch (e) { if (!expected(e)) throw e; failed.push(x); }
  };
  for (let at = 0; at < items.length; at += n) {
    const group = items.slice(at, at + n);
    if (group.length === 1) { await one(group[0]); continue; }
    try { await send(group); done.push(...group); }
    catch (e) { if (!expected(e)) throw e; for (const x of group) await one(x); }
  }
  return { done, failed };
}
