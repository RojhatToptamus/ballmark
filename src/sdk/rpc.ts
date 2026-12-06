// A fetch for web3.js `Connection` ({ fetch: rpcFetch(...) }) that suits public endpoints: it spaces requests, gives
// each attempt a time limit (web3.js sets none, so one stalled request can block its caller forever), and retries
// network errors, time-outs and HTTP 502, 503 and 504 with exponential backoff. web3.js already retries HTTP 429.
// A sendTransaction request is never repeated here: if the first one was delivered and its answer lost, the repeat
// fails its preflight ("already processed", or "blockhash not found" from a node that is behind) and could make the
// caller sign again. sendAndConfirm rebroadcasts the same signed bytes itself and reads the signature's status.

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
