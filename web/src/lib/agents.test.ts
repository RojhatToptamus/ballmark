import { afterEach, describe, expect, it, vi } from "vitest";
import { agentsApi } from "./agents";

const view = {
  id: "market-maker", market: "1", kind: "market-maker", label: "Test maker", purpose: "Quotes both sides around the mark.", wallet: "RM6osrEsgSjZEUKjVUGAgtuRumgJaAvrgqcu65D1bfy",
  state: "blocked", blockedReason: "the market phase is PRE_OPENING", operator: "active",
  sol: "189020800", walletUsdc: "0", equity: "5000000000", pendingProfit: "0", position: { side: "flat", qty: "0" },
  pnlToday: "-1200000", pnlSinceStart: "35000000", pnlBasis: "equity + pending profit",
  orders: [{ index: 1, side: "ask", price: "1010000", qty: "500000000" }], asOfSlot: 100,
  lastActions: [{ at: "2026-12-06T10:00:00.000Z", what: "placed 8 orders", signatures: ["sig1"] }], lastErrors: [], transitions: [], failedRounds: 0,
  config: { spreadBps: 100, levels: 4 }, bounds: { spreadBps: [50, 300], levels: [1, 4] },
};
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("agents client", () => {
  it("decodes the list, including negative P&L and resolved bounds", async () => {
    vi.stubGlobal("fetch", answer({ agents: [view], updatedAt: "2026-12-06T10:00:05.000Z" }));
    const r = await agentsApi.list();
    expect(r.agents[0].pnlToday).toBe("-1200000");
    expect(r.agents[0].bounds.spreadBps).toEqual([50, 300]);
  });
  it("refuses a list that breaks the contract", async () => {
    vi.stubGlobal("fetch", answer({ agents: [{ ...view, state: "sleeping" }], updatedAt: null }));
    await expect(agentsApi.list()).rejects.toThrow();
  });
  it("sends a configuration change as PATCH with the changed fields", async () => {
    const f = answer({ id: "market-maker", config: { spreadBps: 120 } });
    vi.stubGlobal("fetch", f);
    await agentsApi.configure("market-maker", { spreadBps: 120 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/agents\/market-maker\/config$/);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ spreadBps: 120 });
  });
  it("sends commands as POST", async () => {
    const f = answer({ id: "activity-1", operator: "active" });
    vi.stubGlobal("fetch", f);
    await agentsApi.command("activity-1", "resume");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/agents\/activity-1\/resume$/);
    expect(init.method).toBe("POST");
  });
});
