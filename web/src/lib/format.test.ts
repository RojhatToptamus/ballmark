import { describe, expect, it } from "vitest";
import { ago, changePercentE6, duration, priceMillions, fixed, inputValue, MINUS, percentBps, percentE6, price, shortAddress, oncePer, sol, solExact, units, usdc, withSign } from "./format";

describe("fixed", () => {
  it("formats E6 integers with grouping", () => {
    expect(fixed(1_997_960_000n, 2)).toBe("1,997.96");
    expect(fixed(5_000_091n, 6)).toBe("5.000091");
    expect(fixed(0n, 2)).toBe("0.00");
    expect(fixed(1_234_567_000_000n, 0)).toBe("1,234,567");
  });
  it("rounds half away from zero by default", () => {
    expect(fixed(1_005_000n, 2)).toBe("1.01");
    expect(fixed(1_004_999n, 2)).toBe("1.00");
    expect(fixed(-1_005_000n, 2)).toBe(`${MINUS}1.01`);
  });
  it("never rounds up with floor", () => {
    expect(fixed(497_999_999n, 2, "floor")).toBe("497.99");
    expect(fixed(-1_001n, 2, "floor")).toBe(`${MINUS}0.01`);
  });
  it("never rounds down with ceil", () => {
    expect(fixed(1_001n, 2, "ceil")).toBe("0.01");
    expect(fixed(1_000_000n, 2, "ceil")).toBe("1.00");
  });
  it("does not show a negative zero", () => {
    expect(fixed(-4n, 2)).toBe("0.00");
  });
  it("rejects more than six decimals", () => {
    expect(() => fixed(1n, 7)).toThrow(RangeError);
  });
});

describe("product formats", () => {
  it("prices", () => {
    expect(priceMillions(5_000_091n)).toBe("$5.00m");
    expect(priceMillions(10_000_000n)).toBe("$10.00m");
    expect(price(5_000_091n)).toBe("5.000091");
    expect(price(5_000_091n, 4)).toBe("5.0001");
  });
  it("test USDC", () => {
    expect(usdc(1_997_000_000n)).toBe("1,997.00");
    expect(usdc(497_129_999n, "floor")).toBe("497.12");
    expect(withSign(27_300n, usdc(27_300n))).toBe("+0.03");
    expect(withSign(-6_000_000n, usdc(-6_000_000n))).toBe(`${MINUS}6.00`);
    expect(withSign(0n, usdc(0n))).toBe("0.00");
  });
  it("units are trimmed", () => {
    expect(units(209_090_909n)).toBe("209.09");
    expect(units(300_000_000n)).toBe("300");
    expect(units(4_000n)).toBe("0.004");
    expect(units(0n)).toBe("0");
  });
  it("percentages", () => {
    expect(percentE6(3_529n)).toBe("0.35%");
    expect(percentE6(-3_529n)).toBe(`${MINUS}0.35%`);
    expect(percentBps(300)).toBe("3%");
    expect(percentBps(20)).toBe("0.2%");
  });
  it("changes", () => {
    expect(changePercentE6(3_190n)).toBe("+0.32%");
    expect(changePercentE6(3n)).toBe("+0.0003%");
    expect(changePercentE6(-3_190n)).toBe(`${MINUS}0.32%`);
  });
  it("SOL", () => {
    expect(sol(2_000_000_000n)).toBe("2");
    expect(sol(13_641_840n)).toBe("0.0136");
    expect(sol(13_641_840n, "ceil")).toBe("0.0137");
    expect(solExact(5_000n)).toBe("0.000005");
    expect(solExact(1_234_000_000_001n)).toBe("1,234.000000001");
    expect(solExact(0n)).toBe("0");
  });
  it("frequencies", () => {
    expect(oncePer(3_600)).toBe("once an hour");
    expect(oncePer(1_800)).toBe("once every 30 min");
  });
  it("addresses", () => {
    expect(shortAddress("7qZNHPvRk8fULPQMFYyARHQ2e99ANrnUkJphbPpCMVsX")).toBe("7qZN…MVsX");
  });
});

describe("inputValue", () => {
  it("writes amounts the input parser reads back, never rounding up", () => {
    expect(inputValue(1_234_500_000n)).toBe("1234.5");
    expect(inputValue(497_129_999n, 2)).toBe("497.12");
    expect(inputValue(300_000_000n)).toBe("300");
    expect(inputValue(1n)).toBe("0.000001");
  });
});

describe("duration", () => {
  it("rounds waits up so a retry is never early", () => {
    expect(duration(45)).toBe("45 s");
    expect(duration(61)).toBe("2 min");
    expect(duration(3120)).toBe("52 min");
    expect(duration(3600)).toBe("1 h");
    expect(duration(3_900)).toBe("1 h 5 min");
    expect(duration(14_370)).toBe("4 h"); // 3 h 59 min 30 s, never "3 h 60 min"
    expect(duration(3_570)).toBe("1 h");
  });
});

describe("ago", () => {
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  it("is relative within the last hour", () => {
    expect(ago(now - 12_400, now)).toBe("12 s ago");
    expect(ago(now - 4 * 60_000, now)).toBe("4 min ago");
  });
  it("never shows a negative age", () => {
    expect(ago(now + 5_000, now)).toBe("0 s ago");
  });
});
