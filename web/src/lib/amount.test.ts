import { describe, expect, it } from "vitest";
import { parseAmount, readAs } from "./amount";

const value = (s: string, d?: number) => {
  const r = parseAmount(s, d);
  return r.ok ? r.value : r.reason;
};

describe("parseAmount", () => {
  it("parses plain and grouped numbers into E6", () => {
    expect(value("1234.5")).toBe(1_234_500_000n);
    expect(value("1,234.5")).toBe(1_234_500_000n);
    expect(value(".5")).toBe(500_000n);
    expect(value("12.")).toBe(12_000_000n);
    expect(value(" 0.000001 ")).toBe(1n);
    expect(value("0")).toBe(0n);
  });
  it("reads a single comma as the decimal separator unless three digits follow it", () => {
    expect(value("1,5")).toBe(1_500_000n);
    expect(value("12,3456")).toBe(12_345_600n);
    expect(value(",25")).toBe(250_000n);
    expect(value("1,500")).toBe(1_500_000_000n);
    expect(parseAmount("1,5")).toMatchObject({ comma: "decimal" });
    expect(parseAmount("1,500")).toMatchObject({ comma: "thousands" });
    expect(parseAmount("1500")).not.toHaveProperty("comma");
  });
  it("rejects commas that are neither", () => {
    expect(value("12,34,567")).toBe("Use a dot for decimals, for example 12.5.");
    expect(value("1,5.2")).toBe("Use a dot for decimals, for example 12.5.");
  });
  it("rejects text that is not an amount", () => {
    expect(value("")).toBe("Enter an amount.");
    expect(value(".")).toBe("Enter a number, for example 12.5.");
    expect(value("-5")).toBe("Enter a number, for example 12.5.");
    expect(value("1e3")).toBe("Enter a number, for example 12.5.");
    expect(value("5 USDC")).toBe("Enter a number, for example 12.5.");
  });
  it("limits decimals", () => {
    expect(value("1.0000001")).toBe("Use at most 6 decimals.");
    expect(value("1.123", 2)).toBe("Use at most 2 decimals.");
  });
  it("shows how a comma was read", () => {
    expect(readAs(parseAmount("1,5"))).toBe("Read as 1.5");
    expect(readAs(parseAmount("1,500"))).toBe("Read as 1500");
    expect(readAs(parseAmount("1.5"))).toBeNull();
  });
});
