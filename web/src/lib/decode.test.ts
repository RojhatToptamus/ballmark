import { describe, expect, it } from "vitest";
import { DecodeError, isoDate } from "./decode";

describe("isoDate", () => {
  it("accepts ISO 8601 date-times", () => {
    expect(isoDate("2026-12-03T01:07:10.625Z", "at")).toBe("2026-12-03T01:07:10.625Z");
  });
  it("refuses text the browser cannot read as a date", () => {
    expect(() => isoDate("2026-13-45T99:00:00Z", "at")).toThrow(DecodeError);
    expect(() => isoDate("yesterday", "at")).toThrow(DecodeError);
    expect(() => isoDate(1796263012, "at")).toThrow(DecodeError);
  });
});
