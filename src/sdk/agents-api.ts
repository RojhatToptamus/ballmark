// Wire format of the operator agents' control API (agents/src/control-api.ts), served under /api/agents/. The agents
// and the web app's operator page both use these types; neither imports the other. Amounts are E6 strings (SOL in
// lamports), null when not read yet. Configuration values are whole numbers (test USDC, basis points, minutes).

export type AgentKind = "market-maker" | "activity-bot";
/** The operator's choice: act, pause (orders cancelled, position kept), or stop (orders cancelled, position closed). */
export type AgentOperator = "active" | "paused" | "stopped";
/** running: acts; blocked: a guard holds it (see blockedReason); paused and stopped: the operator's choice. */
export type AgentState = "running" | "blocked" | "paused" | "stopped";
export interface AgentLogEntry { at: string; what: string; signatures?: string[]; error?: string }

export interface AgentView {
  /** `market`: the slug of the agent's market (GET /api/markets). */
  id: string; market: string; kind: AgentKind; label: string; purpose: string; wallet: string;
  state: AgentState; blockedReason: string | null; operator: AgentOperator;
  sol: string | null; walletUsdc: string | null; equity: string | null; pendingProfit: string | null;
  position: { side: "flat" | "long" | "short"; qty: string } | null;
  /** Equity + pending profit versus the value at 00:00 UTC (today) and at first start, net of the agent's own deposits. */
  pnlToday: string | null; pnlSinceStart: string | null; pnlBasis: string;
  orders: { index: number; side: "bid" | "ask"; price: string; qty: string }[];
  asOfSlot: number | null;
  lastActions: AgentLogEntry[]; lastErrors: AgentLogEntry[]; transitions: AgentLogEntry[]; failedRounds: number;
  config: Record<string, number>;
  /** Inclusive bounds of each configuration field, resolved against the current values. */
  bounds: Record<string, [number, number]>;
}
export interface AgentsList { agents: AgentView[]; updatedAt: string | null }

/** GET /api/agents/health. `expected`: the agent should act now; `quoting`: the maker has resting orders now. */
export interface AgentsHealth {
  ok: boolean;
  problems: string[];
  marketMaker: { quoting: boolean; expected: boolean; reason: string };
  activity: { id: string; active: boolean; expected: boolean; reason: string }[];
  startedAt: string;
  lastRoundAt: string | null;
}
