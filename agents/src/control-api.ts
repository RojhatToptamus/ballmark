// Control API of the agents, on 127.0.0.1 only (AGENTS_PORT, default 8789). It has no login of its own: it must be
// reachable only through the reverse proxy, which serves it under /api/agents/ with that prefix removed and
// authenticates every request that is not a GET (Caddy forward_auth against the operator session). Answers are JSON;
// amounts are E6 strings.
//
//   GET   /                 { agents, updatedAt }: state, balances, position, P&L, orders, last actions and errors, config
//   GET   /health           { ok, problems, marketMaker, activity } (see Health in supervisor.ts); answered from memory
//   POST  /pause-all
//   POST  /:id/pause        cancel its orders, keep the position, act no more
//   POST  /:id/resume       run again
//   POST  /:id/stop         cancel its orders and close the position with reduce trades until flat
//   PATCH /:id/config       JSON body with the fields to change; 400 on an unknown field or a value out of bounds
import http from "http";
import { ConfigError } from "./config.ts";
import type { Operator } from "./state.ts";
import { mergeHealth, startingHealth, type Supervisor } from "./supervisor.ts";

const MAX_BODY = 16_384;
const OPERATOR = new Map<string, Operator>([["pause", "paused"], ["resume", "active"], ["stop", "stopped"]]);

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(new ConfigError("the body is too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new ConfigError("the body is not valid JSON")); } });
    req.on("error", reject);
  });
}

/** `current()` holds one supervisor per market; it is empty while the process starts (before the guardian's config is
 *  read): then GET answers from what is known and the commands answer 503. */
export function controlHandler(current: () => Supervisor[], starting: { startedAt: number; botIds: string[] }) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? "/", "http://localhost"), seg = url.pathname.split("/").filter(Boolean), m = req.method ?? "GET";
      const sups = current();
      if (!sups.length) {
        if (m === "GET" && seg.length === 0) return reply(200, { agents: [], updatedAt: null });
        if (m === "GET" && seg.length === 1 && seg[0] === "health") return reply(200, startingHealth(starting.startedAt, starting.botIds));
        return reply(503, { error: "starting" });
      }
      const rounds = sups.map((x) => x.lastRoundAt);
      if (m === "GET" && seg.length === 0) return reply(200, { agents: sups.flatMap((x) => x.views()), updatedAt: rounds.includes(null) ? null : new Date(Math.min(...(rounds as number[]))).toISOString() });
      if (m === "GET" && seg.length === 1 && seg[0] === "health") return reply(200, mergeHealth(sups.map((x) => ({ market: x.market, health: x.health() }))));
      if (m === "POST" && seg.length === 1 && seg[0] === "pause-all") {
        for (const x of sups) for (const id of x.ids()) x.setOperator(id, "paused");
        return reply(200, { paused: sups.flatMap((x) => x.ids()) });
      }
      if (seg.length === 2) {
        const id = decodeURIComponent(seg[0]), cmd = seg[1], sup = sups.find((x) => x.ids().includes(id));
        if (!sup) return reply(404, { error: `no agent "${id}"` });
        const operator = OPERATOR.get(cmd);
        if (m === "POST" && operator) { sup.setOperator(id, operator); return reply(200, { id, operator }); }
        if (m === "PATCH" && cmd === "config") return reply(200, { id, config: sup.patchConfig(id, await readBody(req)) });
      }
      return reply(m === "GET" || m === "POST" || m === "PATCH" ? 404 : 405, { error: "not found" });
    } catch (e) {
      if (e instanceof ConfigError) return reply(400, { error: e.message });
      return reply(500, { error: "internal error" });
    }
  };
}

export function startControlApi(current: () => Supervisor[], starting: { startedAt: number; botIds: string[] }, port: number): Promise<http.Server> {
  const server = http.createServer(controlHandler(current, starting));
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => resolve(server)); });
}
