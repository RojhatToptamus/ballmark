// Runtime checks for API answers. A financial screen must not show a number read from a field that is
// missing or malformed, so every answer is checked against the wire contract before the UI sees it.

export class DecodeError extends Error {
  constructor(readonly path: string, readonly expected: string) {
    super(`${path} is not ${expected}`);
    this.name = "DecodeError";
  }
}

export type Decoder<T> = (value: unknown, path: string) => T;

const fail = (path: string, expected: string): never => {
  throw new DecodeError(path, expected);
};

export const str: Decoder<string> = (v, p) => (typeof v === "string" ? v : fail(p, "a string"));
/** An ISO 8601 date-time string that the browser can parse; an invalid date would otherwise break formatting. */
export const isoDate: Decoder<string> = (v, p) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)) ? v : fail(p, "an ISO 8601 date"));
export const bool: Decoder<boolean> = (v, p) => (typeof v === "boolean" ? v : fail(p, "a boolean"));
export const int: Decoder<number> = (v, p) => (typeof v === "number" && Number.isSafeInteger(v) ? v : fail(p, "an integer"));

/** Non-negative integer encoded as a decimal string (E6 amounts, quantities). */
export const u64: Decoder<string> = (v, p) => (typeof v === "string" && /^\d+$/.test(v) ? v : fail(p, "an unsigned integer string"));
/** Signed integer encoded as a decimal string. */
export const i64: Decoder<string> = (v, p) => (typeof v === "string" && /^-?\d+$/.test(v) ? v : fail(p, "an integer string"));
export const base58: Decoder<string> = (v, p) => (typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,88}$/.test(v) ? v : fail(p, "a base58 string"));
/** An EVM address: 0x and 40 hex digits (any letter case). */
export const evmAddress: Decoder<string> = (v, p) => (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) ? v : fail(p, "an EVM address"));

/** A string union. Listing the members as object keys makes the compiler check that none is missing. */
export function literal<T extends string>(members: Record<T, true>): Decoder<T> {
  const set = new Set<string>(Object.keys(members));
  return (v, p) => (typeof v === "string" && set.has(v) ? (v as T) : fail(p, `one of ${[...set].join(", ")}`));
}

/** `null` and a missing field both decode to null. */
export const nullable = <T>(d: Decoder<T>): Decoder<T | null> => (v, p) => (v === null || v === undefined ? null : d(v, p));
export const optional = <T>(d: Decoder<T>): Decoder<T | undefined> => (v, p) => (v === undefined ? undefined : d(v, p));

export const array = <T>(d: Decoder<T>): Decoder<T[]> => (v, p) => (Array.isArray(v) ? v.map((x, i) => d(x, `${p}[${i}]`)) : fail(p, "an array"));

export function object<T>(shape: { [K in keyof T]-?: Decoder<T[K]> }): Decoder<T> {
  return (v, p) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(p, "an object");
    const out = {} as T;
    for (const key in shape) out[key] = shape[key]((v as Record<string, unknown>)[key], `${p}.${key}`);
    return out;
  };
}

/** A union discriminated by its `type` field, with one decoder per member. */
export function tagged<T extends { type: string }>(variants: { [K in T["type"]]: Decoder<Extract<T, { type: K }>> }): Decoder<T> {
  const byType = variants as Record<string, Decoder<T>>;
  return (v, p) => {
    const type = typeof v === "object" && v !== null ? (v as { type?: unknown }).type : undefined;
    if (typeof type !== "string" || !Object.hasOwn(byType, type)) return fail(`${p}.type`, `one of ${Object.keys(byType).join(", ")}`);
    return byType[type](v, p);
  };
}
