// Integer arithmetic of the core program, reproduced exactly (E6 fixed point, floor or ceiling as the core does).

/** ceil(a × b / d) for non-negative operands. */
export const mulDivCeil = (a: bigint, b: bigint, d: bigint) => (a * b + d - 1n) / d;

/** Inclusive execution band: a fill may be at most floor(mark × maxMoveBps / 10,000) away from the mark. */
export function priceBand(mark: bigint, maxMoveBps: bigint): { low: bigint; high: bigint } {
  const d = (mark * maxMoveBps) / 10_000n;
  return { low: mark - d, high: mark + d };
}
