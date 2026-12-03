// Parsing of amounts typed by the user. The result is an E6 bigint or a reason why the text is not an amount.
import { inputValue } from "./format";

/** `comma` says how a comma in the text was read, so the field can show the value it means. */
export type ParsedAmount = { ok: true; value: bigint; comma?: "decimal" | "thousands" } | { ok: false; reason: string };

const PLAIN = /^(\d*)(?:\.(\d*))?$/;
const GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;

/** One comma, no dot, and not exactly three digits after the comma: "1,5", "12,3456" or ",25". */
const DECIMAL_COMMA = /^\d*,(?!\d{3}$)\d*$/;

/**
 * Parses "1234.5", "1,234.5" or ".5" into E6. A single comma with no dot is a decimal separator ("1,5" is 1.5)
 * unless exactly three digits follow it ("1,500" is 1500). Any other comma is refused instead of guessed.
 */
export function parseAmount(input: string, maxDecimals = 6): ParsedAmount {
  let text = input.trim();
  if (text === "") return { ok: false, reason: "Enter an amount." };
  let comma: "decimal" | "thousands" | undefined;
  if (DECIMAL_COMMA.test(text)) {
    text = text.replace(",", ".");
    comma = "decimal";
  } else if (text.includes(",")) {
    if (!GROUPED.test(text)) return { ok: false, reason: "Use a dot for decimals, for example 12.5." };
    comma = "thousands";
  }
  const m = PLAIN.exec(text.replace(/,/g, ""));
  if (!m || (m[1] === "" && (m[2] ?? "") === "")) return { ok: false, reason: "Enter a number, for example 12.5." };
  const frac = m[2] ?? "";
  if (frac.length > maxDecimals) return { ok: false, reason: `Use at most ${maxDecimals} decimals.` };
  const value = BigInt(m[1] || "0") * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  return comma ? { ok: true, value, comma } : { ok: true, value };
}

/** "Read as 1.5" when a comma decided the value, so the user sees how the field was read; null otherwise. */
export const readAs = (p: ParsedAmount | null) => (p?.ok && p.comma ? `Read as ${inputValue(p.value)}` : null);
