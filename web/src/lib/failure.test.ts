import { describe, expect, it, vi } from "vitest";
import { ApiFailure } from "./api";
import { describeRefusal } from "./failure";

describe("describeRefusal", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  it("gives the guardian's reason as a sentence", () => {
    const e = new ApiFailure("http", "/fixings", "x", 502, undefined, "could not download the document: HTTP 404");
    expect(describeRefusal(e)).toBe("Could not download the document: HTTP 404.");
  });
  it("names an ended operator session without repeating the server text", () => {
    expect(describeRefusal(new ApiFailure("http", "/fixings/a/approve", "x", 401, undefined, "sign-in required"))).toBe("Your session ended. Sign in again.");
  });
  it("falls back to the read wording when the service is down", () => {
    expect(describeRefusal(new ApiFailure("unreachable", "/fixings", "x"))).toMatch(/^The market service cannot be reached/);
  });
});
