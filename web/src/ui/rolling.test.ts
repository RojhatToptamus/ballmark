import { describe, expect, it } from "vitest";
import { rollSegments } from "./rolling";

const text = (s: ReturnType<typeof rollSegments>) => s.map((x) => x.char).join("");

describe("rolling digits", () => {
  it("renders exactly the formatted value", () => {
    for (const [a, b] of [["€23.95m", "€23.97m"], ["1,499.85", "1,500.02"], ["+0.32%", "−0.41%"], [null, "€5.00m"]] as const) expect(text(rollSegments(a, b))).toBe(b);
  });

  it("rolls only the digits that changed", () => {
    expect(rollSegments("€23.95m", "€23.97m").filter((s) => s.from !== null)).toEqual([{ char: "7", from: "5" }]);
    expect(rollSegments("1,499.85", "1,500.02").filter((s) => s.from !== null).map((s) => s.char).join("")).toBe("50002");
  });

  it("does not roll on the first render, on a length change or for signs", () => {
    expect(rollSegments(null, "€5.00m").every((s) => s.from === null)).toBe(true);
    expect(rollSegments("€9.99m", "€10.00m").every((s) => s.from === null)).toBe(true);
    expect(rollSegments("+0.32%", "−0.32%").every((s) => s.from === null)).toBe(true);
  });
});
