// Agent configuration: defaults, fixed bounds and validation. Amounts are whole test USDC (integers) here and become
// E6 bigints where they are used; rates are whole basis points, times whole minutes. The operator changes a value
// with PATCH /agents/:id/config; every field is checked against the bounds below and the change applies next round.

export interface MakerConfig {
  /** Distance of the first level from the mark, and of each further level, in basis points. */
  spreadBps: number; levels: number; levelStepBps: number;
  /** Notional of one level, the inventory cap and the daily loss budget, in whole test USDC. */
  levelNotionalUsdc: number; inventoryCapUsdc: number; dailyLossUsdc: number;
  /** A resting order is replaced when its price is off by more than this, in basis points. */
  requoteBps: number;
  /** Sizes in units are derived again only when the mark has moved more than this since the last sizing. */
  resizeBps: number;
  /** The maker asks the faucet while equity + wallet USDC is below this (whole test USDC). */
  collateralTargetUsdc: number;
}

export interface BotConfig {
  /** Wait after a close before the next open, in minutes: uniform in [minGapMin, maxGapMin]. */
  minGapMin: number; maxGapMin: number;
  /** How long a position is held, in minutes: uniform in [holdMin, holdMax]. */
  holdMin: number; holdMax: number;
  /** Size of an open: uniform in [sizeMinBps, sizeMaxBps] of the open interest's notional, clamped to [minUsdc, maxUsdc]. */
  sizeMinBps: number; sizeMaxBps: number; minUsdc: number; maxUsdc: number;
  /** Only resting orders within this distance from the mark are taken, in basis points. */
  takeWithinBps: number;
  dailyLossUsdc: number;
  collateralTargetUsdc: number;
}

export type AgentConfig = MakerConfig | BotConfig;

export const MAKER_DEFAULTS: MakerConfig = {
  spreadBps: 100, levels: 4, levelStepBps: 50, levelNotionalUsdc: 500, inventoryCapUsdc: 8_000, dailyLossUsdc: 5_000,
  requoteBps: 25, resizeBps: 500, collateralTargetUsdc: 50_000,
};
/** The two makers of a market interleave their levels (A at 0.5%, 1.1%, 1.7%, 2.3% from the mark; B at 0.8%, 1.4%,
 *  2.0%, 2.6%), so the book shows 8 levels a side. Each collateral target covers its cap plus twice its larger side. */
export const MAKER_A_DEFAULTS: MakerConfig = { ...MAKER_DEFAULTS, spreadBps: 50, levelStepBps: 60, inventoryCapUsdc: 5_000, dailyLossUsdc: 2_500, collateralTargetUsdc: 15_000 };
export const MAKER_B_DEFAULTS: MakerConfig = { ...MAKER_A_DEFAULTS, spreadBps: 80, levelNotionalUsdc: 1_000, collateralTargetUsdc: 20_000 };
export const BOT_DEFAULTS: BotConfig = {
  minGapMin: 8, maxGapMin: 20, holdMin: 30, holdMax: 120, sizeMinBps: 100, sizeMaxBps: 500, minUsdc: 50, maxUsdc: 500,
  takeWithinBps: 150, dailyLossUsdc: 1_000, collateralTargetUsdc: 1_000,
};

type Bounds<T> = { [K in keyof T]: [min: number | keyof T, max: number | keyof T] };
/** Inclusive bounds. A field name as a bound means "the value of that field". */
export const MAKER_BOUNDS: Bounds<MakerConfig> = {
  spreadBps: [50, 300], levels: [1, 4], levelStepBps: [10, 200], levelNotionalUsdc: [50, 2_000], inventoryCapUsdc: [500, 20_000],
  dailyLossUsdc: [100, 20_000], requoteBps: [5, 200], resizeBps: [100, 2_000], collateralTargetUsdc: [1_000, 200_000],
};
export const BOT_BOUNDS: Bounds<BotConfig> = {
  minGapMin: [2, 60], maxGapMin: ["minGapMin", 240], holdMin: [5, 600], holdMax: ["holdMin", 600],
  sizeMinBps: [10, 2_000], sizeMaxBps: ["sizeMinBps", 2_000], minUsdc: [10, 1_000], maxUsdc: ["minUsdc", 2_000],
  takeWithinBps: [10, 300], dailyLossUsdc: [100, 20_000], collateralTargetUsdc: [100, 20_000],
};

export class ConfigError extends Error {}

/** The current config with `patch` applied, or a ConfigError naming the first field that is unknown, not a whole
 *  number, or out of bounds. The result is checked as a whole, so a patch cannot leave min above max. */
export function applyPatch<T extends AgentConfig>(current: T, patch: unknown, bounds: Bounds<T>): T {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new ConfigError("the body must be a JSON object");
  const next = { ...current } as unknown as Record<string, number>;
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(bounds, k)) throw new ConfigError(`unknown field "${k}"; allowed: ${Object.keys(bounds).join(", ")}`);
    if (typeof v !== "number" || !Number.isSafeInteger(v)) throw new ConfigError(`${k} must be a whole number`);
    next[k] = v;
  }
  return validate(next as unknown as T, bounds);
}

export function validate<T extends AgentConfig>(c: T, bounds: Bounds<T>): T {
  const v = c as unknown as Record<string, number>;
  const at = (b: number | PropertyKey) => (typeof b === "number" ? b : v[b as string]);
  for (const [k, [lo, hi]] of Object.entries(bounds) as [string, [number | string, number | string]][]) {
    const min = at(lo), max = at(hi), x = v[k];
    if (typeof x !== "number" || !Number.isSafeInteger(x)) throw new ConfigError(`${k} must be a whole number`);
    if (x < min || x > max) throw new ConfigError(`${k} must be between ${min}${typeof lo === "string" ? ` (${lo})` : ""} and ${max}${typeof hi === "string" ? ` (${hi})` : ""}, got ${x}`);
  }
  return c;
}

/** A stored config merged over the defaults; a stored value that is out of bounds falls back to the whole default. */
export function loadConfig<T extends AgentConfig>(stored: unknown, defaults: T, bounds: Bounds<T>): T {
  try { return applyPatch(defaults, stored ?? {}, bounds); } catch { return { ...defaults }; }
}
