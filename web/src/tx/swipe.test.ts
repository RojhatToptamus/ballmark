import { describe, expect, it } from "vitest";
import { swipeOutcome } from "./swipe";

describe("swipeOutcome", () => {
  it("dismisses past a third of the toast's width, to the side of the swipe", () => {
    expect(swipeOutcome(120, 343)).toBe("right");
    expect(swipeOutcome(-120, 343)).toBe("left");
  });

  it("puts the toast back after a shorter swipe", () => {
    expect(swipeOutcome(100, 343)).toBe("back");
    expect(swipeOutcome(-100, 343)).toBe("back");
    expect(swipeOutcome(0, 343)).toBe("back");
  });

  it("puts the toast back when it has no width", () => {
    expect(swipeOutcome(50, 0)).toBe("back");
  });
});
