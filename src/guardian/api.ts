// HTTP API of the guardian service; the wire format is src/sdk/api-types.ts. Reads are public. Decisions on
// transfer claims, the opening and the retirement need the operator's session (src/guardian/auth.ts). The faucet is a
// rate-limited test facility. Nothing here signs user transactions: users trade with their own keys, directly on-chain.
// Every market's routes answer under /m/<slug>/ and, for the default market (the first one not retired), also without
// the prefix. Sign-in, health, the markets list and the faucet are shared.
import { getAddress } from "ethers";
import { errorText, redactUrls } from "../redact.ts";
import http from "http";
import fs from "fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { Chain } from "../chain.ts";
import { Client } from "../client.ts";
import { CLUSTER, DATA, DEMO_TRANSFERS, GUARDIAN, IS_LOCAL, OPS, PROPOSALS, READ_RPC, READ_RPC_MAX_RPS } from "../config.ts";
import { methodsOf, rpcFetch } from "../sdk/rpc.ts";
import { chainConfigOf } from "../deployment.ts";
import type { AuctionState, AuthSession, BookSnapshot, DemoSwitch, DemoTransfersState, Health, MarketSummary, OperatorAccount, OpsHealth, OpsProblem, TransferRulesInfo, PortfolioSummary, ProposalInput, PublicConfig, TradingAccounts } from "../sdk/api-types.ts";
import { findTradingAccounts, usdcAccount } from "../sdk/accounts.ts";
import { fetchRestingOrders, orderToWire } from "../sdk/book.ts";
import { priceBand } from "../sdk/math.ts";
import { Guardian } from "./guardian.ts";
import { addressKey, Faucet } from "./faucet.ts";
import { claimView } from "./transfer-oracle.ts";
import { RequestError } from "./request-error.ts";
import * as L from "../percolator/index.ts";
import { indexedFigures, simulatedFigures } from "./markets.ts";
import { opsProblems, opsText } from "./ops.ts";
import { operatorAccountsReader } from "./operator-accounts.ts";
import { autoSubmits, demoTransferProblem, demoUsage } from "./demo-transfers.ts";
import { Auth, type AuditEntry, type Operator, requireSameOrigin } from "./auth.ts";

/** `operator` is the account from operatorFromEnv; null (localnet only) refuses every operator action. */
export interface ApiOptions { port: number; host: string; operator: Operator | null; publicRpc: string; faucet: Faucet }

/** Headers of the public routes: any site may read them and propose. */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-expose-headers": "x-sha256, retry-after",
};
/** Headers of the sign-in and operator routes: no CORS header, so no other site can call them from a browser. */
const PRIVATE = { "cache-control": "no-store" };
const MAX_BODY_BYTES = 16 * 1024 * 1024; // a proposal may carry a base64 document of up to 10 MB
const DECISIONS = new Map([["review", "REVIEW"], ["approve", "APPROVE"], ["reject", "REJECT"]] as const);
/** The sign-in routes and every route that needs the operator's session, also under /m/<slug>/. */
export function isPrivatePath(url: string | undefined): boolean {
  let seg: string[];
  // decoded as the router decodes it, so that an encoded path gets the same headers as the route it reaches
  try { seg = new URL(url ?? "/", "http://x").pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { return true; }
  if (seg[0] === "m") seg = seg.slice(2);
  return seg[0] === "auth" || seg[0] === "admin" || (seg[0] === "fixings" && seg.length === 3 && DECISIONS.has(seg[2] as "review"));
}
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
export function cached<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  // `ms` counts from the end of a load, and no load starts while one runs: when reads queue behind a request limit,
  // requests share the running load instead of adding more reads to the queue.
  let at = 0, value: Promise<T> | null = null, loading = false;
  return () => {
    if (!value || (!loading && Date.now() - at > ms)) {
      loading = true;
      const v = load();
      value = v;
      v.then(() => { at = Date.now(); }, () => { if (value === v) value = null; }).finally(() => { loading = false; });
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

/** The JSON-RPC methods that READ_RPC_URL serves: account reads only. A request with any other method
 *  (getProgramAccounts, transaction history, balances, simulations) goes to the guardian's own endpoint. */
export const READ_RPC_METHODS: ReadonlySet<string> = new Set(["getAccountInfo", "getMultipleAccounts", "getSlot"]);

/** The API's read connection on the guardian's `endpoint`, with its own budget (RPC_MAX_RPS). With `readRpc`
 *  (READ_RPC_URL), a request whose methods are all in READ_RPC_METHODS goes there instead, spaced by READ_RPC_MAX_RPS,
 *  and web3.js does not retry HTTP 429 answers, so that a rate limit cannot snowball. */
export function readChain(endpoint: string, payer: Chain["payer"], readRpc: string | null = READ_RPC): Chain {
  const c = new Chain(endpoint, payer);
  c.keepLog = false;
  if (!readRpc) return c;
  const own = c.fetch, account = rpcFetch({ maxRps: READ_RPC_MAX_RPS });
  const route: typeof fetch = (input, init) => {
    const m = methodsOf(init?.body);
    return m.length > 0 && m.every((x) => READ_RPC_METHODS.has(x)) ? account(readRpc, init) : own(input, init);
  };
  c.conn = new Connection(endpoint, { commitment: "confirmed", fetch: route, disableRetryOnRateLimit: true });
  return c;
}

/** The API server. `drain(deadline)` is for a graceful stop: the server stops taking connections, answers requests
 *  that still arrive on open connections with 503, and resolves true when the running requests have ended, or false at
 *  `deadline` (ms since the epoch) with requests still running. */
export type ApiServer = http.Server & { drain(deadline: number): Promise<boolean> };

type Reply = (code: number, v: unknown, headers?: Record<string, string>) => void;
/** What the markets' routes share: the API's read connection, the options and the operator's session. */
interface Shared {
  reads: Chain; o: ApiOptions; operatorAccounts: () => OperatorAccount[];
  operator(req: http.IncomingMessage): string;
  action<T>(username: string, req: http.IncomingMessage, detail: string, run: () => Promise<T>): Promise<T>;
}

/** The routes and figures of one market. */
function marketApi(g: Guardian, sh: Shared) {
  const { reads, o, operatorAccounts, operator, action } = sh;
  const cfg = chainConfigOf(g.d), rc = new Client(reads, g.d);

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
        slug: g.d.slug, address: cfg.market.toBase58(), id: cfg.marketId.toString(), oracleAuthority: mk.oracleAuth.toBase58(), player: g.d.player,
        params: {
          imBps: Number(mk.imBps), mmBps: Number(mk.mmBps), minMm: mk.minMm.toString(), tradeFeeBps: Number(mk.tradeFeeBps),
          liqFeeBps: Number(mk.liqFeeBps), maxMoveBps: Number(mk.maxMoveBps), impactFeeBps: Number(mk.maxInsDrawBps),
          maxStalenessSlots: Number(mk.maxStaleness), exitWindowSlots: Number(mk.exitWindow), premiumDecaySlots: mk.funding?.decaySlots ?? 0,
        },
      },
      oiCapUsdc: GUARDIAN.oiCapUsd.toString(),
      faucet: await o.faucet.info(),
      operatorAccounts: operatorAccounts(),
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
  /** An automatic submission to UMA (demo market) is running: the next proposal waits for it. */
  let autoSubmitting = false;
  /** The operator's switch for self-service transfer fees, kept in the guardian's store (it survives restarts and
   *  deployments). Every change is in the audit log. */
  const demoSwitch = () => g.store.meta<DemoSwitch>("demoTransfers") ?? { enabled: false, changedAt: null, changedBy: null };
  const transfersInfo = (): TransferRulesInfo => ({ autoSubmit: autoSubmits(demoSwitch().enabled, g.d.player.fictional), minFeeBps: Number(DEMO_TRANSFERS.minFactorBps),
    maxFeeBps: Number(DEMO_TRANSFERS.maxFactorBps), cooldownSeconds: DEMO_TRANSFERS.cooldownSeconds });
  const demoState = (): DemoTransfersState => {
    const u = demoUsage(g.oracle.list(), Date.now()), sw = demoSwitch();
    return { ...sw, fictional: g.d.player.fictional, active: autoSubmits(sw.enabled, g.d.player.fictional), relay: g.oracle.relayBalance !== undefined,
      limits: { maxPerDay: DEMO_TRANSFERS.maxPerDay, maxWeiPerDay: DEMO_TRANSFERS.maxWeiPerDay.toString(), maxOpenBonds: DEMO_TRANSFERS.maxOpenBonds,
        minFeeBps: Number(DEMO_TRANSFERS.minFactorBps), maxFeeBps: Number(DEMO_TRANSFERS.maxFactorBps), cooldownSeconds: DEMO_TRANSFERS.cooldownSeconds },
      usage: { submissions24h: u.submissions24h, weiSpent24h: u.weiSpent24h.toString(), openBonds: u.openBonds } };
  };
  const proposalWait = (ip: string): number => {
    const now = Date.now(), client = addressKey(ip);
    while (proposals.length && now - proposals[0].at >= 3_600_000) proposals.shift();
    if (PROPOSALS.perIpPerHour <= 0) return 0;
    const mine = proposals.filter((p) => p.client === client);
    return mine.length < PROPOSALS.perIpPerHour ? 0 : Math.ceil((mine[mine.length - PROPOSALS.perIpPerHour].at + 3_600_000 - now) / 1000);
  };
  const state = cached(1_000, () => g.marketState(reads.conn));

  /** This market's entry of GET /markets, read on the API's own connection; the 24-hour figures from the store. */
  const summary = cached(1_000, async (): Promise<MarketSummary> => {
    const { context, value } = await reads.conn.getAccountInfoAndContext(g.d.market, "confirmed");
    if (!value) throw new Error(`market account ${g.d.market.toBase58()} not found`);
    const mk = L.parseMarket(value.data), asOfSlot = context.slot;
    const now = Math.floor(Date.now() / 1000);
    const figures = indexedFigures(g.store, { now, createdAt: Math.floor(Date.parse(g.d.createdAt) / 1000), indexedThrough: g.indexer.health.lastSlot, asOfSlot });
    const simulated24h = simulatedFigures(g.store, now, new Set(operatorAccounts().map((a) => a.wallet)), figures.volume24hUsdc !== null);
    return { slug: g.d.slug, id: g.d.marketId.toString(), address: g.d.market.toBase58(), player: g.d.player, phase: g.phase(mk, L.deficitMode(value.data)),
      markPrice: mk.markPrice.toString(), oiLong: mk.oiLong.toString(), maxOi: mk.maxOi.toString(), ...figures, simulated24h, asOfSlot };
  });

  /** This market's part of GET /health/ops: two balance reads (Solana, EVM) and the market account. */
  async function ops(): Promise<OpsProblem[]> {
    const c = g.oracle.active();
    const claim = c ? { status: c.status, secondsSinceAssertion: c.uma ? Math.max(0, Math.floor(Date.now() / 1000) - c.uma.assertedAt) : null, delivered: c.uma?.delivered ?? false } : null;
    try {
      const [lamports, relayWei, info, slot] = await Promise.all([reads.conn.getBalance(g.admin.publicKey, "confirmed"), g.oracle.relayBalance?.() ?? null,
        reads.conn.getAccountInfo(g.d.market, "confirmed"), reads.conn.getSlot("confirmed")]);
      if (!info) throw new Error("market account not found");
      const age = Math.max(0, slot - Number(L.parseMarket(info.data).lastOracleSlot));
      return opsProblems({ adminLamports: BigInt(lamports), relayWei, oracleAgeSlots: age, claim }, OPS);
    } catch (e) {
      console.error(`[api] operations figures of ${g.d.slug}: ${redactUrls((e as Error).message)}`);
      return ["figures_unavailable"];
    }
  }

  /** The derived addresses only (one RPC call); the getProgramAccounts scan for accounts at other addresses is left
   *  to clients that need it (sdk findTradingAccounts with `scan`). */
  async function tradingAccounts(owner: PublicKey): Promise<TradingAccounts> {
    const found = await findTradingAccounts(reads.conn, cfg, owner);
    return { owner: owner.toBase58(), portfolio: found.portfolio?.toBase58() ?? null, book: found.book?.toBase58() ?? null, usdcAccount: usdcAccount(cfg, owner).toBase58() };
  }

  /** Answers a request of this market's routes (`seg` without the /m/<slug> prefix). Returns false when no route
   *  matches. */
  async function route(req: http.IncomingMessage, res: http.ServerResponse, seg: string[], q: URLSearchParams, reply: Reply): Promise<boolean> {
    const pageQuery = () => ({ limit: intParam(q, "limit"), before: q.get("before") ?? undefined });
    const get = req.method === "GET", post = req.method === "POST";
    const done = (code: number, v: unknown, headers?: Record<string, string>) => { reply(code, v, headers); return true; };
    if (get && seg.length === 1 && seg[0] === "config") return done(200, { ...(await publicConfig()), transfers: transfersInfo() });
    if (get && seg.length === 1 && seg[0] === "state") return done(200, await state());
    if (get && seg.length === 1 && seg[0] === "book") return done(200, await book());
    if (get && seg.length === 2 && seg[0] === "accounts") return done(200, await tradingAccounts(walletParam(seg[1], "owner")));
    if (get && seg.length === 3 && seg[0] === "accounts" && seg[2] === "activity") return done(200, g.store.activity(walletParam(seg[1], "owner").toBase58(), pageQuery()));
    if (get && seg.length === 2 && seg[0] === "history" && seg[1] === "mark") return done(200, { points: g.store.marks({ since: intParam(q, "since"), limit: intParam(q, "limit") }) });
    if (get && seg.length === 2 && seg[0] === "history" && seg[1] === "trades") return done(200, g.store.trades(pageQuery()));
    if (get && seg.length === 1 && seg[0] === "auction") return done(200, await auction());
    if (get && seg.length === 2 && seg[0] === "portfolio") {
      let p: PublicKey;
      try { p = new PublicKey(seg[1]); } catch { throw new RequestError("not a valid public key"); }
      return done(200, portfolioSummary(await rc.view(p)));
    }
    if (get && seg.length === 1 && seg[0] === "events") return done(200, g.store.events(pageQuery()));
    if (seg[0] === "fixings") {
      // the latest `limit` claims (default 100, at most 500), oldest first
      if (get && seg.length === 1) return done(200, g.oracle.list().slice(-Math.min(Math.max(1, intParam(q, "limit") ?? 100), 500)).map(claimView));
      if (post && seg.length === 1) {
        const wait = proposalWait(clientAddress(req));
        if (wait > 0) throw new RequestError(`proposal limit for this address reached; try again in ${wait} s`, 429, { retryAfterSeconds: wait });
        const input = await readJson(req) as unknown as ProposalInput;
        if (!autoSubmits(demoSwitch().enabled, g.d.player.fictional)) {
          const claim = await g.oracle.propose(input);
          proposals.push({ at: Date.now(), client: addressKey(clientAddress(req)) });
          return done(201, claimView(claim));
        }
        // self-service: one submission at a time, checked and claimed before anything waits
        if (autoSubmitting) throw new RequestError("another transfer fee is being submitted; try again in a minute", 409);
        autoSubmitting = true;
        try {
          const mark = L.parseMarket((await reads.conn.getAccountInfo(g.d.market, "confirmed"))!.data).markPrice;
          const fee = typeof input?.feeUsd === "string" && /^\d{1,19}$/.test(input.feeUsd) ? BigInt(input.feeUsd) : null;
          const problem = fee === null ? null // the proposal's own validation explains a malformed fee
            : demoTransferProblem({ fee, mark, opened: g.state.opened, claims: g.oracle.list(), submitting: false, nowMs: Date.now() }, DEMO_TRANSFERS);
          if (problem) throw new RequestError(problem, 409);
          let claim = await g.oracle.propose(input);
          proposals.push({ at: Date.now(), client: addressKey(clientAddress(req)) });
          try { claim = await g.oracle.decide(claim.id, "REVIEW", "automatic submission (demo market)", undefined, { selfService: true }); }
          catch (e) { void g.record({ type: "guardian", level: "warning" }, null, `The automatic submission of transfer claim ${claim.id} to UMA failed and can be repeated by the operator: ${redactUrls(errorText(e))}`).catch(() => {}); }
          return done(201, claimView(claim));
        } finally { autoSubmitting = false; }
      }
      const claim = g.oracle.get(seg[1] ?? "");
      if (!claim) throw new RequestError("unknown claim", 404);
      if (get && seg.length === 2) return done(200, claimView(claim));
      if (get && seg.length === 3 && seg[2] === "document") {
        const size = (await fs.promises.stat(claim.document.file)).size; // throws before any header when the file is gone
        res.writeHead(200, { ...CORS, ...documentHeaders(claim.id, claim.document.contentType), "x-sha256": claim.document.sha256, "content-length": String(size) });
        fs.createReadStream(claim.document.file).on("error", () => res.destroy()).pipe(res);
        return true;
      }
      const decision = DECISIONS.get(seg[2] as "review");
      if (post && seg.length === 3 && decision) {
        const user = operator(req);
        const b = await readJson(req);
        return done(200, claimView(await action(user, req, `${seg[2]} claim ${claim.id}`, async () => {
          if (decision === "REVIEW" && !g.state.opened) throw new RequestError("the market has not opened yet; a transfer claim can be submitted to UMA only after the opening auction", 409);
          // the public claim history names the role, not the account
          return g.oracle.decide(claim.id, decision, "operator", optionalText(b.note, "note"));
        })));
      }
    }
    if (seg.length === 2 && seg[0] === "admin" && seg[1] === "demo-transfers") {
      const user = operator(req);
      if (get) return done(200, demoState());
      if (post) {
        const b = await readJson(req);
        if (typeof b.enabled !== "boolean") throw new RequestError("enabled must be true or false");
        const enabled = b.enabled;
        await action(user, req, `turn self-service transfer fees ${enabled ? "on" : "off"}`, async () => {
          if (enabled && !g.d.player.fictional) throw new RequestError("self-service transfer fees are allowed only on a market of a fictional player", 409);
          g.store.setMeta("demoTransfers", { enabled, changedAt: new Date().toISOString(), changedBy: user } satisfies DemoSwitch);
        });
        return done(200, demoState());
      }
    }
    if (post && seg.length === 2 && seg[0] === "admin" && seg[1] === "open") {
      const user = operator(req);
      const atMark = (await readJson(req)).atMark === true;
      await action(user, req, atMark ? `open market ${g.d.slug} at the current mark` : `open market ${g.d.slug}`, () => g.open({ atMark }));
      return done(200, await g.marketState());
    }
    if (post && seg.length === 2 && seg[0] === "admin" && seg[1] === "retire") {
      const user = operator(req);
      await action(user, req, `retire market ${g.d.slug}`, () => g.retire());
      return done(200, await g.marketState());
    }
    return false;
  }

  return { g, route, summary, health, ops };
}

export function startApi(markets: Guardian[], o: ApiOptions): ApiServer {
  const first = markets[0];
  // API reads of every market use one connection with its own request budget, so that keeper and oracle transactions
  // never wait behind them, and one READ_RPC_MAX_RPS limit covers all markets' account reads. It only reads; the admin
  // key it holds signs nothing here.
  const reads = readChain(first.chain.conn.rpcEndpoint, first.chain.payer);
  /** Every sign-in and operator action goes to the guardian log and the first market's store; no API route serves them. */
  const audit = (e: AuditEntry) => {
    console.log(`[audit] ${e.at} ${e.kind} user=${JSON.stringify(e.username)} client=${e.client} ${e.ok ? "ok" : "refused"}: ${e.detail}`);
    try { first.store.addAudit(e); } catch (err) { console.error(`[audit] could not store the entry: ${(err as Error).message}`); }
  };
  // Secure is off only on localnet, where the guardian and the app run over plain HTTP.
  const auth = new Auth(o.operator, { secure: !IS_LOCAL, audit });
  if (!o.operator) console.log("[auth] no operator account (ADMIN_USER): operator actions are refused");
  /** The signed-in operator of a state-changing operator request: same origin and a valid session, or an error. */
  const operator = (req: http.IncomingMessage): string => { requireSameOrigin(req, GUARDIAN.trustProxy); return auth.require(req); };
  /** Runs an operator action and records it, with its outcome, in the audit log. */
  async function action<T>(username: string, req: http.IncomingMessage, detail: string, run: () => Promise<T>): Promise<T> {
    const entry = { kind: "action" as const, username, client: clientAddress(req), detail };
    try {
      const r = await run();
      audit({ at: new Date().toISOString(), ...entry, ok: true });
      return r;
    } catch (e) {
      audit({ at: new Date().toISOString(), ...entry, ok: false, detail: `${detail}: ${e instanceof RequestError ? e.message : "failed"}` });
      throw e;
    }
  }
  /** The operator's disclosed accounts (operator-accounts.ts), read again when the file changes. */
  const operatorAccounts = operatorAccountsReader(DATA);
  const apis = markets.map((g) => marketApi(g, { reads, o, operatorAccounts, operator, action }));
  /** The market of the routes without a prefix: the first one that is not retired. */
  const defaultMarket = () => apis.find((m) => !m.g.state.retired) ?? apis[0];

  /** GET /health: the default market's figures; ok only while every market's guardian and indexer are healthy. */
  const health = cached(1_000, async (): Promise<Health> => {
    const all = await Promise.all(apis.map((m) => m.health()));
    return { ...all[apis.indexOf(defaultMarket())], ok: all.every((h) => h.ok) };
  });
  /** GET /health/ops, cached for a minute: the problems of every market, each code once. */
  const ops = cached(60_000, async (): Promise<OpsHealth> => {
    const codes = [...new Set((await Promise.all(apis.map((m) => m.ops()))).flat())];
    return { ok: codes.length === 0, problems: codes.map((code) => ({ code, message: opsText(code) })) };
  });

  async function route(req: http.IncomingMessage, res: http.ServerResponse, reply: Reply) {
    let seg: string[], q: URLSearchParams;
    try { const url = new URL(req.url ?? "/", "http://x"); seg = url.pathname.split("/").filter(Boolean).map(decodeURIComponent); q = url.searchParams; }
    catch { throw new RequestError("malformed request path"); }
    const get = req.method === "GET", post = req.method === "POST";
    if (req.method === "OPTIONS") { res.writeHead(204, isPrivatePath(req.url) ? PRIVATE : CORS); return res.end(); }
    if (seg[0] === "auth" && seg.length === 2) {
      // For the reverse proxy (Caddy forward_auth in front of the agents' control API), which passes on the browser's
      // headers: 204 for a same-origin request with a valid operator session, 403 from another site, 401 otherwise.
      if (get && seg[1] === "check") {
        let status = 204;
        try { requireSameOrigin(req, GUARDIAN.trustProxy); if (!auth.session(req)) status = 401; } catch { status = 403; }
        res.writeHead(status, PRIVATE);
        return res.end();
      }
      if (get && seg[1] === "session") {
        const s = auth.session(req);
        return reply(200, (s ? { signedIn: true, username: s.username, expiresAt: new Date(s.expiresAt).toISOString() } : { signedIn: false }) satisfies AuthSession);
      }
      if (post && seg[1] === "login") {
        requireSameOrigin(req, GUARDIAN.trustProxy);
        const b = await readJson(req), r = await auth.login(b.username, b.password, clientAddress(req));
        if (r.ok) return reply(200, { signedIn: true, username: r.username, expiresAt: new Date(r.expiresAt).toISOString() } satisfies AuthSession, { "set-cookie": r.cookie });
        if (r.retryAfterSeconds) throw new RequestError(`too many failed sign-in attempts; try again in ${r.retryAfterSeconds} s`, 429, { retryAfterSeconds: r.retryAfterSeconds });
        throw new RequestError("wrong username or password", 401);
      }
      if (post && seg[1] === "logout") {
        requireSameOrigin(req, GUARDIAN.trustProxy);
        const s = auth.session(req);
        if (s) audit({ at: new Date().toISOString(), kind: "logout", username: s.username, client: clientAddress(req), ok: true, detail: "signed out" });
        return reply(200, { signedIn: false } satisfies AuthSession, { "set-cookie": auth.logout(req) });
      }
    }
    // the faucet serves the one test-USDC mint of every market, so it also answers under a market's prefix
    const faucet = async () => reply(200, await o.faucet.grant(walletParam((await readJson(req)).owner, "owner"), clientAddress(req)));
    if (seg[0] === "m") {
      const m = apis.find((x) => x.g.d.slug === seg[1]);
      if (!m) throw new RequestError("unknown market", 404);
      if (post && seg.length === 3 && seg[2] === "faucet") return faucet();
      if (await m.route(req, res, seg.slice(2), q, reply)) return;
      throw new RequestError("not found", 404);
    }
    if (get && seg.length === 1 && seg[0] === "health") return reply(200, await health());
    if (get && seg.length === 2 && seg[0] === "health" && seg[1] === "ops") { const r = await ops(); return reply(r.ok ? 200 : 503, r); }
    if (get && seg.length === 1 && seg[0] === "markets") return reply(200, await Promise.all(apis.map((m) => m.summary())));
    if (post && seg.length === 1 && seg[0] === "faucet") return faucet();
    if (await defaultMarket().route(req, res, seg, q, reply)) return;
    throw new RequestError("not found", 404);
  }

  let inFlight = 0, draining = false;
  const idleWaiters: (() => void)[] = [];
  const server = http.createServer((req, res) => {
    const base = isPrivatePath(req.url) ? PRIVATE : CORS;
    if (draining) {
      res.writeHead(503, { ...base, "content-type": "application/json", "retry-after": "5", connection: "close" });
      return res.end(JSON.stringify({ error: "the guardian is restarting; try again in a few seconds" }));
    }
    inFlight++;
    let open = true;
    const ended = () => { if (!open) return; open = false; if (--inFlight === 0) idleWaiters.splice(0).forEach((w) => w()); };
    res.once("finish", ended); res.once("close", ended);
    const reply = (code: number, v: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { ...base, ...headers, "content-type": "application/json" });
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
