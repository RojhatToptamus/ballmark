// HTTP API of the guardian service. Reads are public. Decisions on transfer claims and the opening need the
// admin token. Nothing here signs user transactions: users trade with their own keys, directly on-chain.
import http from "http";
import fs from "fs";
import { PublicKey } from "@solana/web3.js";
import { Guardian } from "./guardian.ts";

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof PublicKey ? x.toBase58() : x));
async function body(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

export function startApi(g: Guardian, port: number, adminToken: string): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x"), seg = url.pathname.split("/").filter(Boolean);
    const reply = (code: number, v: unknown) => { res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end(json(v)); };
    const admin = () => { if (req.headers["x-admin-token"] !== adminToken) throw Object.assign(new Error("admin token required"), { http: 401 }); return "admin"; };
    try {
      if (req.method === "GET" && seg[0] === "state") return reply(200, await g.status());
      if (req.method === "GET" && seg[0] === "book") return reply(200, await g.client.orderBook());
      if (req.method === "GET" && seg[0] === "portfolio" && seg[1]) return reply(200, await g.client.view(new PublicKey(seg[1])));
      if (req.method === "GET" && seg[0] === "events") return reply(200, g.state.events);
      if (req.method === "GET" && seg[0] === "fixings" && !seg[1]) return reply(200, g.oracle.list());
      if (req.method === "GET" && seg[0] === "fixings" && seg[2] === "document") {
        const c = g.oracle.get(seg[1]); if (!c) return reply(404, { error: "unknown claim" });
        res.writeHead(200, { "content-type": c.document.contentType, "x-sha256": c.document.sha256 }); return res.end(fs.readFileSync(c.document.file));
      }
      if (req.method === "GET" && seg[0] === "fixings" && seg[1]) { const c = g.oracle.get(seg[1]); return c ? reply(200, c) : reply(404, { error: "unknown claim" }); }
      if (req.method === "POST" && seg[0] === "fixings" && !seg[1]) return reply(201, await g.oracle.propose(await body(req)));
      if (req.method === "POST" && seg[0] === "fixings" && ["review", "approve", "reject"].includes(seg[2])) {
        const by = admin(), b = await body(req);
        return reply(200, g.oracle.decide(seg[1], seg[2].toUpperCase() as "REVIEW" | "APPROVE" | "REJECT", b.by ?? by, b.note));
      }
      if (req.method === "POST" && seg[0] === "admin" && seg[1] === "open") { admin(); return reply(200, await g.open()); }
      reply(404, { error: "not found" });
    } catch (e) { reply((e as any).http ?? 400, { error: (e as Error).message }); }
  });
  server.listen(port, "127.0.0.1");
  return server;
}
