// Display formatting. Amounts arrive as E6 fixed-point bigints (prices: 1.000000 = USD 1 million of transfer
// fee; quantities in units; test USDC with 6 decimals) and stay bigints until they become text.

/** Shown for a value that is not known. A known zero is shown as a number. */
export const DASH = "—";
/** Typographic minus sign, used for every negative value. */
export const MINUS = "−";

/** "nearest" rounds half away from zero. "floor" never rounds up: use it for amounts a user can act on. "ceil"
 *  never rounds down: use it for amounts a user must have. */
export type Rounding = "nearest" | "floor" | "ceil";

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const trimZeros = (s: string) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);

/** E6 integer as a decimal string with `decimals` places (0 to 6) and thousands separators. */
export function fixed(v: bigint, decimals: number, rounding: Rounding = "nearest"): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) throw new RangeError("decimals must be 0 to 6");
  const unit = 10n ** BigInt(6 - decimals);
  let q = v / unit;
  const r = v % unit;
  if (r !== 0n) {
    if (rounding === "floor") {
      if (v < 0n) q -= 1n;
    } else if (rounding === "ceil") {
      if (v > 0n) q += 1n;
    } else if ((r < 0n ? -r : r) * 2n >= unit) {
      q += v < 0n ? -1n : 1n;
    }
  }
  const negative = q < 0n;
  const digits = (negative ? -q : q).toString().padStart(decimals + 1, "0");
  const int = group(digits.slice(0, digits.length - decimals));
  const text = decimals ? `${int}.${digits.slice(digits.length - decimals)}` : int;
  return negative ? MINUS + text : text;
}

/** Adds "+" to a positive value. Negative values already carry the minus sign from `fixed`. */
export const withSign = (v: bigint, text: string) => (v > 0n ? `+${text}` : text);

/** An E6 amount as text for an input field: no grouping, rounded down, trailing zeros trimmed ("1234.5"). */
export const inputValue = (v: bigint, decimals = 6) => trimZeros(fixed(v, decimals, "floor").replace(/,/g, ""));

/** Full-precision price: "5.000091". */
export const price = (v: bigint, decimals = 6) => fixed(v, decimals);

/** The one price format: a price is millions of US dollars of transfer fee, "$5.00m" (`decimals` 2 by default). */
export const usdMillions = (v: bigint, decimals = 2) => `$${fixed(v, decimals)}m`;
/** A transfer fee in whole US dollars (equal to the price in E6 units): "$7,500,000". */
export const usdFee = (feeUsd: bigint) => `$${fixed(feeUsd * 1_000_000n, 0)}`;

/** Test USDC with two decimals: "1,997.96". */
export const usdc = (v: bigint, rounding: Rounding = "nearest") => fixed(v, 2, rounding);

/** Quantity in units, trimmed: "209.09", "300". Small non-zero quantities keep up to six decimals. */
export function units(v: bigint, rounding: Rounding = "nearest"): string {
  const two = fixed(v, 2, rounding);
  const tooSmall = v !== 0n && /^−?0\.00$/.test(two);
  return trimZeros(tooSmall ? fixed(v, 6, rounding) : two);
}

/** Lamports as SOL with up to four decimals: "0.0136". */
export const sol = (lamports: bigint, rounding: Rounding = "floor") => trimZeros(fixed(lamports / 1_000n + (rounding === "ceil" && lamports % 1_000n ? 1n : 0n), 4, rounding));

/** Lamports as SOL to the last lamport, for network fees: 5000n → "0.000005". */
export const solExact = (lamports: bigint) => trimZeros(`${group((lamports / 1_000_000_000n).toString())}.${(lamports % 1_000_000_000n).toString().padStart(9, "0")}`);

/** A fraction in E6 (1,000,000 = 100%) as a percentage: 3529n → "0.35%". */
export const percentE6 = (v: bigint, decimals = 2) => `${fixed(v * 100n, decimals)}%`;

/** A relative change in E6 with a sign, precise enough to show that it is not zero: "+0.32%", "+0.0003%". */
export function changePercentE6(v: bigint): string {
  let decimals = 2;
  while (decimals < 4 && v !== 0n && fixed(v * 100n, decimals) === fixed(0n, decimals)) decimals++;
  return withSign(v, percentE6(v, decimals));
}

/** Basis points as a percentage: 300 → "3%". */
export const percentBps = (bps: number) => `${trimZeros((bps / 100).toFixed(2))}%`;

export const integer = (n: number) => group(String(Math.trunc(n)));

export const shortAddress = (a: string) => (a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** A wait in seconds as "45 s", "52 min" or "1 h 5 min", rounded up. With "floor" (elapsed time that must not be
 *  overstated, such as history coverage) it rounds down instead. */
export function duration(seconds: number, rounding: "ceil" | "floor" = "ceil"): string {
  if (rounding === "floor") {
    const t = Math.max(0, Math.floor(seconds));
    if (t < 60) return `${t} s`;
    if (t < 3600) return `${Math.floor(t / 60)} min`;
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s} s`;
  // whole minutes, rounded up first, so that 3 h 59 min 30 s reads "4 h", not "3 h 60 min"
  const minutes = Math.ceil(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** How often something may happen: "once an hour", "once a day", otherwise "once every 30 min". */
export function oncePer(seconds: number): string {
  if (seconds === 3_600) return "once an hour";
  if (seconds === 86_400) return "once a day";
  return `once every ${duration(seconds)}`;
}

/** Relative time for the last hour ("12 s ago"), a clock time today, a date before that. */
export function ago(atMs: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return absolute(atMs, nowMs);
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fullDateTime = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });

/** "14:03" for today, "2 Dec 2026, 14:03" otherwise. */
export function absolute(atMs: number, nowMs: number): string {
  const sameDay = new Date(atMs).toDateString() === new Date(nowMs).toDateString();
  return (sameDay ? clock : dateTime).format(atMs);
}

/** For tooltips and detail views: "3 Dec 2026, 14:03:12 CET". */
export const fullTime = (atMs: number) => fullDateTime.format(atMs);
