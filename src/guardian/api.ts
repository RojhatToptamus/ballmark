// HTTP API of the guardian service; the wire format is src/sdk/api-types.ts. Reads are public. Decisions on
// transfer claims and the opening need the admin token. The faucet is a rate-limited test facility. Nothing here
// signs user transactions: users trade with their own keys, directly on-chain.
import { getAddress } from "ethers";
import { redactUrls } from "../redact.ts";
import http from "http";
import fs from "fs";
import crypto from "crypto";
import { PublicKey } from "@solana/web3.js";
import { Chain } from "../chain.ts";
import { Client } from "../client.ts";
import { CLUSTER, GUARDIAN, PROPOSALS } from "../config.ts";
import { chainConfigOf } from "../deployment.ts";
import type { AuctionState, BookSnapshot, Health, MarketSummary, PortfolioSummary, ProposalInput, PublicConfig, TradingAccounts } from "../sdk/api-types.ts";
import { findTradingAccounts, usdcAccount } from "../sdk/accounts.ts";
import { fetchRestingOrders, orderToWire } from "../sdk/book.ts";
import { priceBand } from "../sdk/math.ts";
import { Guardian } from "./guardian.ts";
import { addressKey, Faucet } from "./faucet.ts";
import { claimView } from "./transfer-oracle.ts";
import { RequestError } from "./request-error.ts";
import * as L from "../percolator/index.ts";
import { indexedFigures } from "./markets.ts";

export interface ApiOptions { port: number; host: string; adminToken: string; publicRpc: string; faucet: Faucet }

/** Words that mark a token copied from an example. */
const PLACEHOLDERS = ["change-me", "changeme", "change_me", "replace-me", "replaceme", "placeholder", "example", "your-token", "your_token", "secret", "password"];
/** The admin token as given, or an error that says why it is refused: it must be at least 32 characters, not a
 *  placeholder from an example and not one character repeated. An empty token would make every caller an admin. */
export function checkAdminToken(token: string | undefined): string {
  if (!token) throw new Error("ADMIN_TOKEN is empty; generate one with: openssl rand -hex 32");
  if (token.length < 32) throw new Error(`ADMIN_TOKEN has ${token.length} characters; at least 32 are required (openssl rand -hex 32)`);
  const lower = token.toLowerCase();
  if (PLACEHOLDERS.some((p) => lower.includes(p))) throw new Error("ADMIN_TOKEN looks like a placeholder from an example; generate one with: openssl rand -hex 32");
  if (new Set(token).size < 8) throw new Error("ADMIN_TOKEN has fewer than 8 different characters; generate one with: openssl rand -hex 32");
  return token;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-admin-token",
  "access-control-expose-headers": "x-sha256, retry-after",
};
const MAX_BODY_BYTES = 16 * 1024 * 1024; // a proposal may carry a base64 document of up to 10 MB
const DECISIONS = new Map([["review", "REVIEW"], ["approve", "APPROVE"], ["reject", "REJECT"]] as const);
/** Document types a browser may show inline. Everything else is served as a download. */
const INLINE_TYPES = new Map([["application/pdf", "pdf"], ["image/png", "png"], ["image/jpeg", "jpg"], ["image/gif", "gif"], ["image/webp", "webp"]]);
const EXTENSIONS = new Map([["text/plain", "txt"], ["text/html", "html"], ["application/json", "json"]]);

/** Headers for a stored document. A proposer chooses its content, and the web app serves this API under its own
 *  origin, so a document must never run as a page there: no type sniffing, a sandbox for everything but PDF, and only
 *  PDF and common images inline. */
export function documentHeaders(id: string, contentType: string): Record<string, string> {
  const type = contentType.split(";")[0].trim().toLowerCase(), inline = INLINE_TYPES.get(type);
  return {
    "content-type": contentType, "x-content-type-options": "nosniff",
    "content-disposition": inline ? "inline" : `attachment; filename="${id}.${EXTENSIONS.get(type) ?? "bin"}"`,
    ...(type === "application/pdf" ? {} : { "content-security-policy": "sandbox" }),
  };
}

/** The client's address: the socket's peer, or behind a trusted reverse proxy the last X-Forwarded-For entry. */
function clientAddress(req: http.IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  const last = GUARDIAN.trustProxy && typeof forwarded === "string" ? forwarded.split(",").at(-1)?.trim() : undefined;
  return (last || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
}

const portfolioSummary = (v: Awaited<ReturnType<Guardian["client"]["view"]>>): PortfolioSummary => ({
  address: v.address.toBase58(), owner: v.owner.toBase58(), capital: v.capital.toString(), lockedMm: v.lockedMm.toString(), equity: v.equity.toString(),
  initialMargin: v.initialMargin.toString(), maintenanceMargin: v.maintenanceMargin.toString(), withdrawable: v.withdrawable.toString(),
  side: v.side, qty: v.qty.toString(), pendingProfit: v.pendingProfit.toString(), lastRefreshSlot: Number(v.lastRefreshSlot),
});
/** The guardian counts as healthy while a tick completed within this window. */
const healthyWithinMs = Math.max(60_000, 20 * GUARDIAN.tickMs);

/** A loader whose result is reused for `ms`; concurrent callers share one request, failures are not cached. */
function cached<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  let at = 0, value: Promise<T> | null = null;
  return () => {
    if (!value || Date.now() - at > ms) {
      at = Date.now();
      const v = load();
      value = v;
      v.catch(() => { if (value === v) value = null; });
    }
    return value;
  };
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY_BYTES) throw new RequestError("request body too large", 413);
    chunks.push(c as Buffer);
  }
  if (!n) return {};
  let v: unknown;
  try { v = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new RequestError("request body is not valid JSON"); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new RequestError("request body must be a JSON object");
  return v as Record<string, unknown>;
}

function walletParam(s: unknown, name: string): PublicKey {
  let k: PublicKey;
  try { k = new PublicKey(String(s ?? "")); } catch { throw new RequestError(`${name} is not a valid public key`); }
  if (!PublicKey.isOnCurve(k.toBytes())) throw new RequestError(`${name} must be a wallet address (an on-curve public key)`);
  return k;
}
/** A non-negative integer query parameter, or undefined when absent. */
function intParam(q: URLSearchParams, name: string): number | undefined {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  if (!/^\d+$/.test(v)) throw new RequestError(`${name} must be a non-negative integer`);
  return Number(v);
}
const optionalText = (v: unknown, name: string, max = 500): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || v.length > max) throw new RequestError(`${name} must be a string of at most ${max} characters`);
  return v;
};

/** The API server. `drain(deadline)` is for a graceful stop: the server stops taking connections, answers requests
 *  that still arrive on open connections with 503, and resolves true when the running requests have ended, or false at
 *  `deadline` (ms since the epoch) with requests still running. */
export type ApiServer = http.Server & { drain(deadline: number): Promise<boolean> };

export function startApi(g: Guardian, o: ApiOptions): ApiServer {
  checkAdminToken(o.adminToken);
  const cfg = chainConfigOf(g.d);
  // API reads use their own connection with its own request budget (RPC_MAX_RPS), so that keeper and oracle
  // transactions never wait behind them. It only reads; the admin key it holds signs nothing here.
  const reads = new Chain(g.chain.conn.rpcEndpoint, g.chain.payer), rc = new Client(reads, g.d);
  reads.keepLog = false;
  const isAdmin = (req: http.IncomingMessage) => {
    const t = req.headers["x-admin-token"];
    if (typeof t !== "string") return false;
    const a = Buffer.from(t), b = Buffer.from(o.adminToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const requireAdmin = (req: http.IncomingMessage) => { if (!isAdmin(req)) throw new RequestError("admin token required", 401); };

  async function health(): Promise<Health> {
    let slot = g.health.lastTickSlot ?? 0, rpcOk = true;
    try { slot = await reads.conn.getSlot("confirmed"); } catch { rpcOk = false; }
    const recent = (t: string | null) => t !== null && Date.now() - Date.parse(t) < healthyWithinMs;
    const ix = g.indexer.health;
    return {
      ok: rpcOk && recent(g.health.lastTickAt) && recent(ix.lastPollAt), cluster: CLUSTER, slot, guardian: { ...g.health },
      indexer: { lastSlot: ix.lastSlot, lagSlots: ix.lastSlot === null ? null : Math.max(0, slot - ix.lastSlot), lastError: ix.lastError },
    };
  }

  const publicConfig = cached(10_000, async (): Promise<PublicConfig> => {
    const mk = await rc.market();
    return {
      cluster: CLUSTER, rpcUrl: o.publicRpc,
      programs: { percolator: cfg.percolator.toBase58(), limitMatcher: cfg.limitMatcher.toBase58() },
      dex: cfg.dex.toBase58(), mint: cfg.mint.toBase58(), mintDecimals: cfg.mintDecimals, vault: cfg.vault.toBase58(),
      market: {
        address: cfg.market.toBase58(), id: cfg.marketId.toString(), oracleAuthority: mk.oracleAuth.toBase58(), player: g.d.player,
        params: {
          imBps: Number(mk.imBps), mmBps: Number(mk.mmBps), minMm: mk.minMm.toString(), tradeFeeBps: Number(mk.tradeFeeBps),
          liqFeeBps: Number(mk.liqFeeBps), maxMoveBps: Number(mk.maxMoveBps), impactFeeBps: Number(mk.maxInsDrawBps),
          maxStalenessSlots: Number(mk.maxStaleness), exitWindowSlots: Number(mk.exitWindow), premiumDecaySlots: mk.funding?.decaySlots ?? 0,
        },
      },
      oiCapUsdc: GUARDIAN.oiCapUsd.toString(),
      faucet: await o.faucet.info(),
      ...(g.d.oracle ? { oracle: {
        oracleProgram: g.d.oracle.oracleProgram.toBase58(), feedProgram: g.d.oracle.feedProgram.toBase58(), feed: g.d.oracle.feed.toBase58(),
        wormholeProgram: g.d.oracle.wormhole.toBase58(), emitterChain: g.d.oracle.emitterChain,
        // the emitter is the contract's address left-padded to 32 bytes
        transferFeeOracle: getAddress(`0x${g.d.oracle.emitterAddress.slice(24)}`),
      } } : {}),
    };
  });

  const book = cached(1_000, async (): Promise<BookSnapshot> => {
    const [{ slot, orders }, mk] = await Promise.all([fetchRestingOrders(reads.conn, cfg), rc.market()]);
    const band = priceBand(mk.markPrice, mk.maxMoveBps);
    return { slot, markPrice: mk.markPrice.toString(), band: { low: band.low.toString(), high: band.high.toString() }, orders: orders.map(orderToWire) };
  });

  const auction = cached(2_000, (): Promise<AuctionState> => g.auction(rc));
  /** Accepted proposals of the last hour, by client (an IPv6 client by its /64 network). Kept in memory only. */
  const proposals: { at: number; client: string }[] = [];
  const proposalWait = (ip: string): number => {
    const now = Date.now(), client = addressKey(ip);
    while (proposals.length && now - proposals[0].at >= 3_600_000) proposals.shift();
    if (PROPOSALS.perIpPerHour <= 0) return 0;
    const mine = proposals.filter((p) => p.client === client);
    return mine.length < PROPOSALS.perIpPerHour ? 0 : Math.ceil((mine[mine.length - PROPOSALS.perIpPerHour].at + 3_600_000 - now) / 1000);
  };
  const state = cached(1_000, () => g.marketState(reads.conn));
  /** GET /markets: this deployment's market, read on the API's own connection; the 24-hour figures from the store. */
  const markets = cached(1_000, async (): Promise<MarketSummary[]> => {
    const { context, value } = await reads.conn.getAccountInfoAndContext(g.d.market, "confirmed");
    if (!value) throw new Error(`market account ${g.d.market.toBase58()} not found`);
    const mk = L.parseMarket(value.data), asOfSlot = context.slot;
    const figures = indexedFigures(g.store, { now: Math.floor(Date.now() / 1000), createdAt: Math.floor(Date.parse(g.d.createdAt) / 1000), indexedThrough: g.indexer.health.lastSlot, asOfSlot });
    return [{ id: g.d.marketId.toString(), address: g.d.market.toBase58(), player: g.d.player, phase: g.phase(mk, L.deficitMode(value.data)),
      markPrice: mk.markPrice.toString(), oiLong: mk.oiLong.toString(), maxOi: mk.maxOi.toString(), ...figures, asOfSlot }];
  });
  const cachedHealth = cached(1_000, health);

  /** The derived addresses only (one RPC call); the getProgramAccounts scan for accounts at other addresses is left
   *  to clients that need it (sdk findTradingAccounts with `scan`). */
  async function tradingAccounts(owner: PublicKey): Promise<TradingAccounts> {
    const found = await findTradingAccounts(reads.conn, cfg, owner);
    return { owner: owner.toBase58(), portfolio: found.portfolio?.toBase58() ?? null, book: found.book?.toBase58() ?? null, usdcAccount: usdcAccount(cfg, owner).toBase58() };
  }

  async function route(req: http.IncomingMessage, res: http.ServerResponse, reply: (code: number, v: unknown) => void) {
    let seg: string[], q: URLSearchParams;
    try { const url = new URL(req.url ?? "/", "http://x"); seg = url.pathname.split("/").filter(Boolean).map(decodeURIComponent); q = url.searchParams; }
    catch { throw new RequestError("malformed request path"); }
    const pageQuery = () => ({ limit: intParam(q, "limit"), before: q.get("before") ?? undefined });
    const get = req.method === "GET", post = req.method === "POST";
    if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
    if (get && seg.length === 1 && seg[0] === "health") return reply(200, await cachedHealth());
    if (get && seg.length === 1 && seg[0] === "config") return reply(200, await publicConfig());
    if (get && seg.length === 1 && seg[0] === "state") return reply(200, await state());
    if (get && seg.length === 1 && seg[0] === "markets") return reply(200, await markets());
    if (get && seg.length === 1 && seg[0] === "book") return reply(200, await book());
    if (get && seg.length === 2 && seg[0] === "accounts") return reply(200, await tradingAccounts(walletParam(seg[1], "owner")));
    if (get && seg.length === 3 && seg[0] === "accounts" && seg[2] === "activity") return reply(200, g.store.activity(walletParam(seg[1], "owner").toBase58(), pageQuery()));
    if (get && seg.length === 2 && seg[0] === "history" && seg[1] === "mark") return reply(200, { points: g.store.marks({ since: intParam(q, "since"), limit: intParam(q, "limit") }) });
    if (get && seg.length === 2 && seg[0] === "history" && seg[1] === "trades") return reply(200, g.store.trades(pageQuery()));
    if (get && seg.length === 1 && seg[0] === "auction") return reply(200, await auction());
    if (get && seg.length === 2 && seg[0] === "portfolio") {
      let p: PublicKey;
      try { p = new PublicKey(seg[1]); } catch { throw new RequestError("not a valid public key"); }
      return reply(200, portfolioSummary(await rc.view(p)));
    }
    if (get && seg.length === 1 && seg[0] === "events") return reply(200, g.store.events(pageQuery()));
    if (seg[0] === "fixings") {
      // the latest `limit` claims (default 100, at most 500), oldest first
      if (get && seg.length === 1) return reply(200, g.oracle.list().slice(-Math.min(Math.max(1, intParam(q, "limit") ?? 100), 500)).map(claimView));
      if (post && seg.length === 1) {
        const wait = proposalWait(clientAddress(req));
        if (wait > 0) throw new RequestError(`proposal limit for this address reached; try again in ${wait} s`, 429, { retryAfterSeconds: wait });
        const claim = await g.oracle.propose(await readJson(req) as unknown as ProposalInput);
        proposals.push({ at: Date.now(), client: addressKey(clientAddress(req)) });
        return reply(201, claimView(claim));
      }
      const claim = g.oracle.get(seg[1] ?? "");
      if (!claim) throw new RequestError("unknown claim", 404);
      if (get && seg.length === 2) return reply(200, claimView(claim));
      if (get && seg.length === 3 && seg[2] === "document") {
        const size = (await fs.promises.stat(claim.document.file)).size; // throws before any header when the file is gone
        res.writeHead(200, { ...CORS, ...documentHeaders(claim.id, claim.document.contentType), "x-sha256": claim.document.sha256, "content-length": String(size) });
        fs.createReadStream(claim.document.file).on("error", () => res.destroy()).pipe(res);
        return;
      }
      const decision = DECISIONS.get(seg[2] as "review");
      if (post && seg.length === 3 && decision) {
        requireAdmin(req);
        if (decision === "REVIEW" && !g.state.opened) throw new RequestError("the market has not opened yet; a transfer claim can be submitted to UMA only after the opening auction", 409);
        const b = await readJson(req);
        return reply(200, claimView(await g.oracle.decide(claim.id, decision, optionalText(b.by, "by", 100) ?? "admin", optionalText(b.note, "note"))));
      }
    }
    if (post && seg.length === 2 && seg[0] === "admin" && seg[1] === "open") {
      requireAdmin(req);
      await g.open();
      return reply(200, await g.marketState());
    }
    if (post && seg.length === 1 && seg[0] === "faucet") return reply(200, await o.faucet.grant(walletParam((await readJson(req)).owner, "owner"), clientAddress(req)));
    throw new RequestError("not found", 404);
  }

  let inFlight = 0, draining = false;
  const idleWaiters: (() => void)[] = [];
  const server = http.createServer((req, res) => {
    if (draining) {
      res.writeHead(503, { ...CORS, "content-type": "application/json", "retry-after": "5", connection: "close" });
      return res.end(JSON.stringify({ error: "the guardian is restarting; try again in a few seconds" }));
    }
    inFlight++;
    let open = true;
    const ended = () => { if (!open) return; open = false; if (--inFlight === 0) idleWaiters.splice(0).forEach((w) => w()); };
    res.once("finish", ended); res.once("close", ended);
    const reply = (code: number, v: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { ...CORS, ...headers, "content-type": "application/json" });
      res.end(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof PublicKey ? x.toBase58() : x)));
    };
    route(req, res, reply).catch((e) => {
      if (res.headersSent) return res.destroy();
      if (e instanceof RequestError) {
        const retry = e.extra.retryAfterSeconds;
        return reply(e.status, { error: e.message, ...e.extra }, typeof retry === "number" ? { "retry-after": String(retry) } : {});
      }
      console.error(`[api] ${req.method} ${req.url}: ${redactUrls(String((e as Error).stack ?? e))}`);
      reply(500, { error: "internal error" });
    });
  });
  server.listen(o.port, o.host);
  const api = server as ApiServer;
  api.drain = async (deadline) => {
    draining = true;
    server.close(); // no new connections: a proxy in front retries its connection until the next process listens
    server.closeIdleConnections();
    const done = inFlight === 0 || await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()));
      idleWaiters.push(() => { clearTimeout(timer); resolve(true); });
    });
    server.closeAllConnections();
    return done;
  };
  return api;
}
