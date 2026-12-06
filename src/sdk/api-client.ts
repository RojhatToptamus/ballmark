// Typed client for the guardian HTTP API (wire format: api-types.ts).
import type {
  Activity, AuctionState, AuthSession, BookSnapshot, DecisionInput, FaucetResult, Health, MarkHistory, MarketEvent, MarketState, MarketSummary, Page,
  ProposalInput, PublicConfig, Trade, TradingAccounts, TransferClaimView,
} from "./api-types.ts";

/** A non-2xx answer. `retryAfterSeconds` is set on a 429 (a faucet cooldown, the sign-in limit). */
export class ApiRequestError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfterSeconds: number | null) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export interface PageQuery { limit?: number; before?: string }

export interface ApiClient {
  health(): Promise<Health>;
  config(): Promise<PublicConfig>;
  state(): Promise<MarketState>;
  /** The markets index (today one entry, this deployment's market). */
  markets(): Promise<MarketSummary[]>;
  book(): Promise<BookSnapshot>;
  accounts(owner: string): Promise<TradingAccounts>;
  markHistory(q?: { since?: number; limit?: number }): Promise<MarkHistory>;
  trades(q?: PageQuery): Promise<Page<Trade>>;
  activity(owner: string, q?: PageQuery): Promise<Page<Activity>>;
  events(q?: PageQuery): Promise<Page<MarketEvent>>;
  auction(): Promise<AuctionState>;
  fixings(): Promise<TransferClaimView[]>;
  fixing(id: string): Promise<TransferClaimView>;
  /** The stored document and the SHA-256 the server recorded at proposal time. */
  fixingDocument(id: string): Promise<{ bytes: ArrayBuffer; contentType: string; sha256: string }>;
  propose(input: ProposalInput): Promise<TransferClaimView>;
  /** Operator sign-in. In a browser the session cookie is the browser's (HttpOnly); elsewhere the client keeps it
   *  and sends it with the operator requests below. */
  login(username: string, password: string): Promise<AuthSession>;
  logout(): Promise<AuthSession>;
  session(): Promise<AuthSession>;
  /** Operator decision; needs a session (login). */
  decide(id: string, decision: "review" | "approve" | "reject", input?: DecisionInput): Promise<TransferClaimView>;
  /** Runs the opening auction; needs a session (login). */
  /** `atMark`: open at the current mark when no resting orders cross (the operator's decision). */
  open(opts?: { atMark?: boolean }): Promise<MarketState>;
  /** Test facility: free test USDC (and SOL where enabled). */
  faucet(owner: string): Promise<FaucetResult>;
}

const query = (q: Record<string, string | number | undefined> = {}) => {
  const p = Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return p.length ? `?${p.join("&")}` : "";
};

export function createApiClient(baseUrl: string, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)): ApiClient {
  const base = baseUrl.replace(/\/+$/, "");
  /** The session cookie outside a browser ("name=value"), from the last sign-in. */
  let cookie: string | null = null;
  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (cookie !== null) headers.cookie = cookie;
    const res = await fetchImpl(base + path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) { const pair = set.split(";")[0]; cookie = /=$/.test(pair) ? null : pair; }
    if (res.ok) return res;
    let message = `HTTP ${res.status}`, retry: number | null = null;
    try {
      const e = await res.json() as { error?: string; retryAfterSeconds?: number };
      if (e.error) message = e.error;
      if (typeof e.retryAfterSeconds === "number") retry = e.retryAfterSeconds;
    } catch { /* not a JSON error body */ }
    throw new ApiRequestError(res.status, message, retry);
  }
  const json = async <T>(method: "GET" | "POST", path: string, body?: unknown) => (await call(method, path, body)).json() as Promise<T>;
  const id = (s: string) => encodeURIComponent(s);
  return {
    health: () => json("GET", "/health"),
    config: () => json("GET", "/config"),
    state: () => json("GET", "/state"),
    markets: () => json("GET", "/markets"),
    book: () => json("GET", "/book"),
    accounts: (owner) => json("GET", `/accounts/${id(owner)}`),
    markHistory: (q) => json("GET", `/history/mark${query(q)}`),
    trades: (q) => json("GET", `/history/trades${query(q as Record<string, string | number | undefined>)}`),
    activity: (owner, q) => json("GET", `/accounts/${id(owner)}/activity${query(q as Record<string, string | number | undefined>)}`),
    events: (q) => json("GET", `/events${query(q as Record<string, string | number | undefined>)}`),
    auction: () => json("GET", "/auction"),
    fixings: () => json("GET", "/fixings"),
    fixing: (fid) => json("GET", `/fixings/${id(fid)}`),
    async fixingDocument(fid) {
      const res = await call("GET", `/fixings/${id(fid)}/document`);
      return { bytes: await res.arrayBuffer(), contentType: res.headers.get("content-type") ?? "application/octet-stream", sha256: res.headers.get("x-sha256") ?? "" };
    },
    propose: (input) => json("POST", "/fixings", input),
    login: (username, password) => json("POST", "/auth/login", { username, password }),
    logout: () => json("POST", "/auth/logout", {}),
    session: () => json("GET", "/auth/session"),
    decide: (fid, decision, input = {}) => json("POST", `/fixings/${id(fid)}/${decision}`, input),
    open: (opts) => json("POST", "/admin/open", opts?.atMark ? { atMark: true } : {}),
    faucet: (owner) => json("POST", "/faucet", { owner }),
  };
}
