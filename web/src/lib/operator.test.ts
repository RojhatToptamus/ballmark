import { describe, expect, it } from "vitest";
import { chipText, isSimulated, operatorIndex, operatorOf, usersPart } from "./operator";

const mm = { wallet: "MM111", label: "Test maker", role: "market-maker" as const, purpose: "Quotes both sides around the mark." };
const bot = { wallet: "BOT11", label: "Test bot 1", role: "activity-bot" as const, purpose: "Opens and closes small positions." };
const index = operatorIndex({ operatorAccounts: [mm, bot] });

describe("operator accounts", () => {
  it("finds the operator account behind a wallet, and nothing for a user", () => {
    expect(operatorOf(index, "MM111")).toEqual(mm);
    expect(operatorOf(index, "USER1")).toBeNull();
    expect(operatorOf(index, null)).toBeNull();
  });
  it("a guardian without a list labels nothing", () => {
    expect(operatorIndex({}).size).toBe(0);
    expect(operatorIndex(undefined).size).toBe(0);
  });
  it("a fill is simulated only when both sides are operator accounts", () => {
    expect(isSimulated(index, "BOT11", "MM111")).toBe(true);
    expect(isSimulated(index, "USER1", "MM111")).toBe(false);
    expect(isSimulated(index, "USER1", "BOT11")).toBe(false);
  });
  it("the chip names the role", () => {
    expect(chipText(mm)).toBe("Test maker");
    expect(chipText(bot)).toBe("Test bot");
  });
  it("users' part is the total minus the simulated part, unknown when either is", () => {
    expect(usersPart("70000000", "20000000")).toBe(50_000_000n);
    expect(usersPart("70000000", undefined)).toBeNull();
    expect(usersPart(null, "0")).toBeNull();
    expect(usersPart("10", "20")).toBe(0n);
  });
});
