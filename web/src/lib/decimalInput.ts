// Keystroke and paste rules of the amount and price fields (DESIGN.md 8.1): digits and at most one decimal point,
// nothing else. A typed comma becomes the decimal point at once, so the field always shows how it is read. Pasted text
// is cleaned: letters, spaces and currency signs go, and its separators are read as in parseAmount.
import type { ClipboardEvent, KeyboardEvent } from "react";

const DECIMAL = /^\d*\.?\d*$/;
const DIGITS = /^\d*$/;

/** True when the text is a whole or partial number the field accepts. */
export const isDecimalText = (text: string, decimals = true) => (decimals ? DECIMAL : DIGITS).test(text);

/** A typed comma is the decimal point. Null when the result is not a number the field accepts. */
export function typedDecimal(text: string, decimals = true): string | null {
  const next = text.replace(/,/g, ".");
  return isDecimalText(next, decimals) ? next : null;
}

/**
 * Cleans pasted text: "$1,234.50" is "1234.50", "1.234,5" is "1234.5", "12,5" is "12.5", "1,500" is "1500". With
 * both a dot and a comma, the last one is the decimal separator. A single comma followed by exactly three digits, or
 * several commas or dots, group thousands. Any separator after the first decimal point is dropped.
 */
export function pastedDecimal(text: string): string {
  let t = text.replace(/[^\d.,]/g, "");
  const dot = t.lastIndexOf("."), comma = t.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? "." : ",";
    const group = decimal === "." ? "," : ".";
    t = t.split(group).join("").replace(",", ".");
  } else if (comma >= 0) {
    const parts = t.split(",");
    t = parts.length === 2 && parts[1]!.length !== 3 ? parts.join(".") : parts.join("");
  } else if (dot >= 0 && t.split(".").length > 2) {
    t = t.split(".").join("");
  }
  return firstPointOnly(t);
}

/** A whole-number field takes "75000000.00" as 75000000; other decimals stay, and the field refuses them. */
const wholeIfNeeded = (t: string, decimals: boolean) => (decimals ? t : t.replace(/\.0*$/, ""));

/** Drops every decimal point after the first. */
const firstPointOnly = (t: string) => {
  const point = t.indexOf(".");
  return point < 0 ? t : t.slice(0, point + 1) + t.slice(point + 1).replace(/\./g, "");
};

/** True when this key press must not reach the field: a printable key that is not a digit or the first separator. */
export function blocksKey(key: string, modified: boolean, value: string, start: number, end: number, decimals = true): boolean {
  if (modified || key.length !== 1 || (key >= "0" && key <= "9")) return false;
  if (decimals && (key === "." || key === ",")) return /[.,]/.test(value.slice(0, start) + value.slice(end));
  return true;
}

/** Handlers for a controlled amount or price input: keys, typed text and pasted text follow the rules above. */
export function decimalHandlers(value: string, onChange: (value: string) => void, decimals = true) {
  return {
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      if (blocksKey(e.key, e.ctrlKey || e.metaKey || e.altKey, value, el.selectionStart ?? value.length, el.selectionEnd ?? value.length, decimals)) e.preventDefault();
    },
    // Text that arrives without a key press (a phone keyboard, autofill, a drop) is checked here. A single character
    // that is not allowed is refused; longer inserted text is cleaned like pasted text.
    onChange: (e: { target: HTMLInputElement }) => {
      const raw = e.target.value;
      const next = typedDecimal(raw, decimals) ?? (raw.length - value.length > 1 ? wholeIfNeeded(pastedDecimal(raw), decimals) : null);
      if (next !== null && isDecimalText(next, decimals)) onChange(next);
    },
    onPaste: (e: ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? value.length, end = el.selectionEnd ?? value.length;
      // The cleaned text replaces the selection; a decimal point it brings into a field that has one is dropped.
      const next = wholeIfNeeded(firstPointOnly(value.slice(0, start) + pastedDecimal(e.clipboardData.getData("text")) + value.slice(end)), decimals);
      if (isDecimalText(next, decimals)) onChange(next);
    },
  };
}
