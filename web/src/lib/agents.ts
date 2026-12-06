// Client of the operator agents' control API (/api/agents/, wire format in src/sdk/agents-api.ts). Reads are public;
// the commands need the operator's session, which the proxy checks before they reach the agents.
import type { AgentLogEntry, AgentsHealth, AgentsList, AgentView } from "@ballmark/sdk/agents-api";
import { array, bool, DecodeError, type Decoder, int, isoDate, literal, nullable, object, optional, str, u64 } from "./decode";
import { request } from "./api";

/** An object whose values all pass `d`. */
const record = <T>(d: Decoder<T>): Decoder<Record<string, T>> => (v, p) => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new DecodeError(p, "an object");
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, d(x, `${p}.${k}`)]));
};
const pair: Decoder<[number, number]> = (v, p) => {
  if (!Array.isArray(v) || v.length !== 2) throw new DecodeError(p, "a pair of integers");
  return [int(v[0], `${p}[0]`), int(v[1], `${p}[1]`)];
};
const logEntry = object<AgentLogEntry>({ at: isoDate, what: str, signatures: optional(array(str)), error: optional(str) });
const agentView = object<AgentView>({
  id: str, market: str, kind: literal({ "market-maker": true, "activity-bot": true }), label: str, purpose: str, wallet: str,
  state: literal({ running: true, blocked: true, paused: true, stopped: true }), blockedReason: nullable(str),
  operator: literal({ active: true, paused: true, stopped: true }),
  sol: nullable(u64), walletUsdc: nullable(u64), equity: nullable(u64), pendingProfit: nullable(u64),
  position: nullable(object<NonNullable<AgentView["position"]>>({ side: literal({ flat: true, long: true, short: true }), qty: u64 })),
  pnlToday: nullable(signed), pnlSinceStart: nullable(signed), pnlBasis: str,
  orders: array(object<AgentView["orders"][number]>({ index: int, side: literal({ bid: true, ask: true }), price: u64, qty: u64 })),
  asOfSlot: nullable(int), lastActions: array(logEntry), lastErrors: array(logEntry), transitions: array(logEntry), failedRounds: int,
  config: record(int), bounds: record(pair),
});
function signed(v: unknown, p: string): string {
  if (typeof v === "string" && /^-?\d+$/.test(v)) return v;
  throw new DecodeError(p, "an integer string");
}
const agentsList = object<AgentsList>({ agents: array(agentView), updatedAt: nullable(isoDate) });
const agentsHealth = object<AgentsHealth>({
  ok: bool, problems: array(str), marketMaker: object<AgentsHealth["marketMaker"]>({ quoting: bool, expected: bool, reason: str }),
  activity: array(object<AgentsHealth["activity"][number]>({ id: str, active: bool, expected: bool, reason: str })), startedAt: isoDate, lastRoundAt: nullable(isoDate),
});
const ack: Decoder<unknown> = (v) => v;

export type AgentCommand = "pause" | "resume" | "stop";
export const agentsApi = {
  list: (signal?: AbortSignal) => request("/agents/", agentsList, { signal }),
  health: (signal?: AbortSignal) => request("/agents/health", agentsHealth, { signal }),
  command: (id: string, command: AgentCommand) => request(`/agents/${encodeURIComponent(id)}/${command}`, ack, { body: {} }),
  pauseAll: () => request("/agents/pause-all", ack, { body: {} }),
  configure: (id: string, patch: Record<string, number>) => request(`/agents/${encodeURIComponent(id)}/config`, ack, { body: patch, method: "PATCH" }),
};
