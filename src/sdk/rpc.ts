// A fetch for web3.js `Connection` ({ fetch: rpcFetch(...) }) that suits public endpoints: it spaces requests, gives
// each attempt a time limit (web3.js sets none, so one stalled request can block its caller forever), and retries
// network errors, time-outs and HTTP 502, 503 and 504 with exponential backoff. web3.js already retries HTTP 429.
// A sendTransaction request is never repeated here: if the first one was delivered and its answer lost, the repeat
// fails its preflight ("already processed", or "blockhash not found" from a node that is behind) and could make the
// caller sign again. sendAndConfirm rebroadcasts the same signed bytes itself and reads the signature's status.

import { Connection } from "@solana/web3.js";

export interface RpcFetchOptions {
  /** Requests per second, 0 = no spacing (default 0). Each call of a JSON-RPC batch counts. */
  maxRps?: number;
  /** Retries after the first attempt (default 4: waits of 0.5, 1, 2 and 4 s). */
  retries?: number;
  /** Time limit of one attempt in ms (default 30,000). */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRY_STATUS = new Set([502, 503, 504]);
/** JSON-RPC method names in a request body (one call or a batch). */
export function methodsOf(body: unknown): string[] {
  if (typeof body !== "string") return [];
  try { const j = JSON.parse(body); return (Array.isArray(j) ? j : [j]).map((c) => String(c?.method)); } catch { return []; }
}

export function rpcFetch(opts: RpcFetchOptions = {}): typeof fetch {
  const maxRps = opts.maxRps ?? 0, retries = opts.retries ?? 4, timeoutMs = opts.timeoutMs ?? 30_000;
  const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  let next = 0;
  return async (input, init) => {
    const methods = methodsOf(init?.body), tries = methods.includes("sendTransaction") ? 0 : retries;
    // a JSON-RPC batch of n calls counts as n requests at the endpoint, so it takes n places in the spacing
    const weight = Math.max(1, methods.length);
    for (let attempt = 0; ; attempt++) {
      if (maxRps > 0) {
        const now = Date.now(), at = Math.max(now, next);
        next = at + (1000 / maxRps) * weight;
        if (at > now) await sleep(at - now);
      }
      try {
        const limit = AbortSignal.timeout(timeoutMs);
        const res = await f(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
        if (!RETRY_STATUS.has(res.status) || attempt >= tries) return res;
      } catch (e) {
        if (attempt >= tries || init?.signal?.aborted) throw e;
      }
      await sleep(500 * 2 ** attempt);
    }
  };
}

/** One RPC endpoint with its own request spacing. Share one between connections, so that they share its limit. `url`
 *  can carry an API key: it is never logged. */
export interface RpcEndpoint { url: string; fetch: typeof fetch }
export function rpcEndpoint(url: string, maxRps: number, opts: Omit<RpcFetchOptions, "maxRps"> = {}): RpcEndpoint {
  return { url, fetch: rpcFetch({ ...opts, maxRps }) };
}

export interface RpcFailoverOptions {
  /** Errors at the current endpoint within `windowMs` that move to the next one (default 3 within 60 s). Answers in
   *  between do not reset the count: an endpoint that refuses one kind of call keeps answering the others. */
  errors?: number;
  windowMs?: number;
  /** Interval of the probe (one getSlot) of the higher endpoints while below the first (default 60 s). A connection
   *  that trips again within `windowMs` of climbing back doubles the interval, up to `maxProbeMs` (default 15 min); after
   *  `probeResetMs` (default 10 min) without a trip it starts again from `probeMs`. A getSlot probe cannot see a limit on
   *  one kind of call, so this keeps such an endpoint from being tried every minute. */
  probeMs?: number;
  maxProbeMs?: number;
  probeResetMs?: number;
  /** Time limit of one probe (default 10 s). */
  probeTimeoutMs?: number;
  /** Hears every switch, with the level names and the reason; never a URL. */
  log?: (message: string) => void;
}

export interface RpcFailover {
  /** For web3.js `Connection` ({ fetch }): each request goes to the current endpoint, whatever URL the Connection holds. */
  fetch: typeof fetch;
  /** The current endpoint's level name. */
  level(): string;
  /** A fetch fixed to the endpoint that is current now; its errors still count. */
  pin(): typeof fetch;
  /** Stops the probe timer. */
  stop(): void;
}

/** JSON-RPC error codes that concern the request, not the endpoint: a transaction that fails its simulation. */
const REQUEST_ERRORS = new Set([-32002]);
/** Whether an answer is an error of the endpoint: HTTP not 2xx, or a JSON-RPC error (in any call of a batch). */
async function isError(res: Response): Promise<string | null> {
  if (!res.ok) return `HTTP ${res.status}`;
  const text = await res.clone().text();
  if (!text.includes('"error"')) return null;
  try {
    const j = JSON.parse(text) as { error?: { code?: number } } | { error?: { code?: number } }[];
    const e = (Array.isArray(j) ? j : [j]).find((x) => x?.error && !REQUEST_ERRORS.has(Number(x.error.code)));
    return e ? `RPC error ${e.error?.code ?? "?"}` : null;
  } catch { return null; }
}

/** A connection's failover over an ordered list of endpoints (highest first), with its own breaker: after `errors`
 *  errors within `windowMs` at the current endpoint (any error: HTTP, JSON-RPC, network, time-out), its requests move to the
 *  next endpoint; while below the first, a probe every `probeMs` moves them back to the highest endpoint that answers.
 *  A request that fails is retried once on the next endpoint, so that its caller does not see the failure. `pin()`
 *  (one transaction's lifecycle) is never retried elsewhere. */
export function rpcFailover(endpoints: { name: string; endpoint: RpcEndpoint | null }[], opts: RpcFailoverOptions = {}): RpcFailover {
  const levels = endpoints.filter((e): e is { name: string; endpoint: RpcEndpoint } => !!e.endpoint?.url);
  if (levels.length === 0) throw new Error("an RPC failover needs at least one endpoint");
  const limit = opts.errors ?? 3, windowMs = opts.windowMs ?? 60_000, probeMs = opts.probeMs ?? 60_000, log = opts.log ?? (() => {});
  const maxProbeMs = opts.maxProbeMs ?? 15 * 60_000, probeResetMs = opts.probeResetMs ?? 10 * 60_000;
  let current = 0, recent: number[] = [], timer: ReturnType<typeof setTimeout> | null = null, probing = false;
  let probeEvery = probeMs, climbedAt = -Infinity, trippedAt = -Infinity;

  /** The next probe, while below the first endpoint. */
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (current === 0) return;
    timer = setTimeout(() => void probe().finally(schedule), probeEvery);
    (timer as { unref?: () => void }).unref?.();
  };
  const moveTo = (to: number, reason: string) => {
    if (to === current) return;
    const now = Date.now();
    if (to > current) {
      if (now - trippedAt > probeResetMs) probeEvery = probeMs;
      if (now - climbedAt < windowMs) probeEvery = Math.min(probeEvery * 2, maxProbeMs);
      trippedAt = now;
    } else climbedAt = now;
    log(`RPC ${levels[current].name} → ${levels[to].name}: ${reason}${to > current && probeEvery > probeMs ? `; next probe in ${probeEvery / 1000} s` : ""}`);
    current = to; recent = [];
    schedule();
  };
  const result = (at: number, error: string | null) => {
    if (at !== current || !error) return;
    const now = Date.now();
    recent = [...recent.filter((t) => now - t < windowMs), now];
    if (recent.length >= limit && current < levels.length - 1) moveTo(current + 1, `${limit} errors within ${windowMs / 1000} s, the last ${error}`);
  };
  /** One request at endpoint `i`; its outcome counts for the breaker. `failed`: the endpoint failed it (an error answer
   *  or a thrown error other than the caller's own abort). */
  const attempt = async (i: number, init: RequestInit | undefined): Promise<{ res?: Response; thrown?: unknown; failed: boolean }> => {
    try {
      const res = await levels[i].endpoint.fetch(levels[i].endpoint.url, init);
      const error = await isError(res);
      result(i, error);
      return { res, failed: error !== null };
    } catch (e) {
      const name = (e as Error).name;
      if (name !== "AbortError") result(i, name === "TimeoutError" ? "a time-out" : "a network error");
      return { thrown: e, failed: name !== "AbortError" };
    }
  };
  const answer = (a: { res?: Response; thrown?: unknown }) => { if (a.res) return a.res; throw a.thrown; };
  /** A fetch fixed to endpoint `i`, for one transaction: never retried elsewhere. */
  const fetches = levels.map((_, i): typeof fetch => async (_input, init) => answer(await attempt(i, init)));
  async function probe() {
    if (probing) return;
    probing = true;
    try {
      for (let i = 0; i < current; i++) {
        try {
          const res = await globalThis.fetch(levels[i].endpoint.url, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(opts.probeTimeoutMs ?? 10_000),
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "confirmed" }] }) });
          const j = res.ok ? await res.json() as { result?: unknown } : null;
          if (typeof j?.result === "number") { moveTo(i, "its probe answered"); return; }
        } catch { /* still down: try the next one */ }
      }
    } finally { probing = false; }
  }
  return {
    // A request that the current endpoint fails is sent once more, at once, to the next endpoint, and the caller gets
    // that answer: a client sees no error from a single endpoint while its breaker counts towards a switch.
    fetch: async (_input, init) => {
      const i = current, first = await attempt(i, init);
      if (!first.failed || i === levels.length - 1) return answer(first);
      return answer(await attempt(i + 1, init));
    },
    level: () => levels[current].name,
    pin: () => fetches[current],
    stop: () => { if (timer) clearTimeout(timer); timer = null; },
  };
}

const failovers = new WeakMap<object, RpcFailover>();
/** A web3.js Connection whose requests go through `f`. `url` is only its nominal endpoint. */
export function failoverConnection(url: string, f: RpcFailover): Connection {
  const c = new Connection(url, { commitment: "confirmed", fetch: f.fetch, disableRetryOnRateLimit: true });
  failovers.set(c, f);
  return c;
}
/** For one transaction: a Connection fixed to the endpoint that `conn`'s failover uses now, so that its blockhash, send
 *  and confirmation never mix endpoints. Any other Connection is returned as it is. */
export function onOneEndpoint(conn: Connection): Connection {
  const f = failovers.get(conn);
  return f ? new Connection(conn.rpcEndpoint, { commitment: conn.commitment, fetch: f.pin(), disableRetryOnRateLimit: true }) : conn;
}
