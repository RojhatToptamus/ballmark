import { describe, expect, it } from "vitest";
import { parseAmount } from "./amount";
import { blocksKey, pastedDecimal, typedDecimal } from "./decimalInput";

describe("amount field keys", () => {
  it("lets digits, editing keys and shortcuts through", () => {
    for (const key of ["0", "5", "9", "Backspace", "Delete", "ArrowLeft", "Tab", "Enter"]) expect(blocksKey(key, false, "12", 2, 2)).toBe(false);
    expect(blocksKey("v", true, "12", 2, 2)).toBe(false);
    expect(blocksKey("a", true, "12", 2, 2)).toBe(false);
  });

  it("blocks letters, signs and spaces", () => {
    for (const key of ["j", "k", "e", "E", "-", "+", " ", "€", "/"]) expect(blocksKey(key, false, "", 0, 0)).toBe(true);
  });

  it("allows one decimal separator, also in place of a selected one", () => {
    expect(blocksKey(".", false, "12", 2, 2)).toBe(false);
    expect(blocksKey(",", false, "12", 2, 2)).toBe(false);
    expect(blocksKey(".", false, "12.5", 4, 4)).toBe(true);
    expect(blocksKey(",", false, "12.5", 1, 1)).toBe(true);
    expect(blocksKey(".", false, "12.5", 2, 3)).toBe(false);
  });

  it("allows no separator in a whole-number field", () => {
    expect(blocksKey(".", false, "12", 2, 2, false)).toBe(true);
    expect(blocksKey(",", false, "12", 2, 2, false)).toBe(true);
  });
});

describe("typed text", () => {
  it("reads a typed comma as the decimal point", () => {
    expect(typedDecimal("12,5")).toBe("12.5");
    expect(typedDecimal(",")).toBe(".");
  });

  it("refuses letters and a second separator", () => {
    expect(typedDecimal("jkkk")).toBeNull();
    expect(typedDecimal("12a")).toBeNull();
    expect(typedDecimal("1.2.3")).toBeNull();
    expect(typedDecimal("1,2.3")).toBeNull();
    expect(typedDecimal("12.5", false)).toBeNull();
    expect(typedDecimal("", false)).toBe("");
  });
});

describe("pasted text", () => {
  it.each([
    ["€1,234.50", "1234.50"],
    ["1.234,5", "1234.5"],
    ["12,5", "12.5"],
    ["1,500", "1500"],
    ["1,000,000", "1000000"],
    ["1.234.567", "1234567"],
    ["  42 USDC ", "42"],
    ["jkkk", ""],
    ["0.5", "0.5"],
    ["75,000,000", "75000000"],
  ])("%s becomes %s", (input, out) => {
    expect(pastedDecimal(input)).toBe(out);
  });

  it("gives the same value as parseAmount for the formats both accept", () => {
    for (const input of ["1,234.50", "12,5", "1,500", "1,000,000", "0.5"]) {
      const parsed = parseAmount(input), cleaned = parseAmount(pastedDecimal(input));
      expect(cleaned).toMatchObject({ ok: true, value: parsed.ok ? parsed.value : -1n });
    }
  });
});
