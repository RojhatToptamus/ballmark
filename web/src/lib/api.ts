// Client for the guardian HTTP API. The wire format is the shared contract in src/sdk/api-types.ts; every
// answer is decoded against it before use.
import type {
  Activity, BookOrder, BookSnapshot, ClaimStatus, Cluster, FaucetInfo, FaucetResult, FaucetSolSkipped, Health, MarketParams, MarketPhase,
  MarketState, MarkHistory, MarkPoint, OracleUpdateKind, Page, PlayerInfo, PriceBand, PublicConfig, Side, Trade,
  TradeParty, TransferClaimView,
} from "@ballmark/sdk/api-types";
import { array, base58, bool, DecodeError, type Decoder, i64, int, literal, nullable, object, optional, str, tagged, u64 } from "./decode";

/** Base URL of the guardian API. The dev server forwards /api to the guardian (see vite.config.ts). */
const BASE = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

export type ApiFailureKind = "unreachable" | "http" | "invalid";

export class ApiFailure extends Error {
  constructor(
    readonly kind: ApiFailureKind,
    readonly path: string,
    message: string,
    readonly status?: number,
    /** Set on a 429 answer: when the request may be repeated. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

async function request<T>(path: string, decode: Decoder<T>, init: { signal?: AbortSignal; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: init.body === undefined ? "GET" : "POST",
      signal: init.signal,
      headers: { accept: "application/json", ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ApiFailure("unreachable", path, "The guardian API could not be reached.");
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const fields = typeof body === "object" && body !== null ? (body as { error?: unknown; retryAfterSeconds?: unknown }) : {};
    const reason = typeof fields.error === "string" ? fields.error : null;
    // A 5xx without the API's error body comes from a proxy in front of a guardian that is down.
    if (reason === null && res.status >= 500) throw new ApiFailure("unreachable", path, "The guardian API could not be reached.", res.status);
    const retry = typeof fields.retryAfterSeconds === "number" ? fields.retryAfterSeconds : undefined;
    throw new ApiFailure("http", path, reason ?? `The guardian API answered ${path} with HTTP ${res.status}.`, res.status, retry);
  }
  try {
    return decode(body, "answer");
  } catch (e) {
    if (e instanceof DecodeError) throw new ApiFailure("invalid", path, `The guardian API sent an answer to ${path} that does not match the expected format (${e.message}).`);
    throw e;
  }
}

// ---------------------------------------------------------------- decoders for the contract types

const cluster = literal<Cluster>({ localnet: true, devnet: true, custom: true });
const phase = literal<MarketPhase>({
  PRE_OPENING: true, OPEN: true, FIXING_UNDER_REVIEW: true, FIXING_APPROVED: true, FIXING_CARRYING: true,
  DEFICIT: true, WIND_DOWN: true, RESOLVED: true, TOMBSTONED: true,
});
const claimStatus = literal<ClaimStatus>({ PROPOSED: true, UNDER_REVIEW: true, APPROVED: true, CARRYING: true, DONE: true, REJECTED: true });
const band = object<PriceBand>({ low: u64, high: u64 });

const health = object<Health>({
  ok: bool,
  cluster,
  slot: int,
  guardian: object<Health["guardian"]>({ lastTickAt: nullable(str), lastTickSlot: nullable(int), lastError: nullable(str) }),
  indexer: object<Health["indexer"]>({ lastSlot: nullable(int), lagSlots: nullable(int), lastError: nullable(str) }),
});

const config = object<PublicConfig>({
  cluster,
  rpcUrl: str,
  programs: object<PublicConfig["programs"]>({ percolator: base58, limitMatcher: base58 }),
  dex: base58,
  mint: base58,
  mintDecimals: int,
  vault: base58,
  market: object<PublicConfig["market"]>({
    address: base58,
    id: u64,
    oracleAuthority: base58,
    player: object<PlayerInfo>({ name: str, club: nullable(str), position: nullable(str), fictional: bool }),
    params: object<MarketParams>({
      imBps: int, mmBps: int, minMm: u64, tradeFeeBps: int, liqFeeBps: int, maxMoveBps: int, impactFeeBps: int,
      maxStalenessSlots: int, exitWindowSlots: int, premiumDecaySlots: int,
    }),
  }),
  oiCapUsdc: u64,
  faucet: object<FaucetInfo>({ enabled: bool, usdc: u64, solLamports: u64, cooldownSeconds: int }),
});

const marketState = object<MarketState>({
  slot: int, phase, markPrice: u64, band, premiumE6: i64, lastOracleSlot: int, oracleAgeSlots: int,
  oiLong: u64, oiShort: u64, maxOi: u64, adlLong: u64, adlShort: u64, deficitMode: bool, activeClaimId: nullable(str),
});

const bookOrder = object<BookOrder>({
  book: base58, owner: base58, portfolio: base58, index: int, side: literal<BookOrder["side"]>({ bid: true, ask: true }),
  price: u64, qty: u64, flags: int, expirySlot: int,
});
const book = object<BookSnapshot>({ slot: int, markPrice: u64, band, orders: array(bookOrder) });

const faucetResult = object<FaucetResult>({
  signatures: array(base58), usdc: u64, solLamports: u64,
  solSkipped: nullable(literal<FaucetSolSkipped>({ disabled: true, already_received: true, wallet_has_sol: true, hourly_cap: true, admin_reserve: true })),
});

type Claim = TransferClaimView;
const claim = object<Claim>({
  id: str, player: str, feeEur: u64, source: str, proposer: str, proposedAt: str,
  document: object<Claim["document"]>({ url: nullable(str), sha256: str, bytes: int, contentType: str, fetchedAt: str }),
  status: claimStatus,
  history: array(object<Claim["history"][number]>({ at: str, status: claimStatus, by: str, note: optional(str) })),
  execution: nullable(object<NonNullable<Claim["execution"]>>({ fromMark: nullable(u64), startedSlot: nullable(int), finishedSlot: nullable(int), steps: nullable(int) })),
});

const markPoint = object<MarkPoint>({
  slot: int, blockTime: nullable(int), price: u64, signature: base58,
  kind: literal<OracleUpdateKind>({ opening: true, follow: true, heartbeat: true, carry: true, unknown: true }),
});
const markHistory = object<MarkHistory>({ points: array(markPoint) });

const page = <T,>(item: Decoder<T>) => object<Page<T>>({ items: array(item), nextBefore: nullable(str) });
const party = object<TradeParty>({ owner: base58, portfolio: base58 });
const fees = nullable(object<{ trade: string; impact: string }>({ trade: u64, impact: u64 }));
const buySell = literal<"buy" | "sell">({ buy: true, sell: true });
const trade = object<Trade>({
  id: str, signature: base58, slot: int, blockTime: nullable(int),
  takerSide: buySell, qty: u64, price: u64, markPrice: u64, taker: party, maker: party, fees,
});

type Variant<K extends Activity["type"]> = Extract<Activity, { type: K }>;
const activityBase = { id: str, signature: nullable(base58), slot: int, blockTime: nullable(int) };
const activity = tagged<Activity>({
  account_created: object<Variant<"account_created">>({ ...activityBase, type: literal({ account_created: true }), portfolio: base58, book: nullable(base58) }),
  faucet: object<Variant<"faucet">>({ ...activityBase, type: literal({ faucet: true }), usdc: u64, solLamports: u64 }),
  deposit: object<Variant<"deposit">>({ ...activityBase, type: literal({ deposit: true }), amount: u64, capitalAfter: u64 }),
  withdraw: object<Variant<"withdraw">>({ ...activityBase, type: literal({ withdraw: true }), amount: u64, capitalAfter: u64 }),
  order_placed: object<Variant<"order_placed">>({ ...activityBase, type: literal({ order_placed: true }), side: literal({ bid: true, ask: true }), price: u64, qty: u64, index: int }),
  order_cancelled: object<Variant<"order_cancelled">>({ ...activityBase, type: literal({ order_cancelled: true }), index: nullable(int) }),
  trade: object<Variant<"trade">>({
    ...activityBase, type: literal({ trade: true }), role: literal({ taker: true, maker: true }), side: buySell,
    qty: u64, price: u64, markPrice: u64, fees,
  }),
  liquidation: object<Variant<"liquidation">>({ ...activityBase, type: literal({ liquidation: true }), qty: u64, qtyKind: literal({ units: true, raw: true }), fee: u64, shortfall: u64, markPrice: u64 }),
  adl: object<Variant<"adl">>({ ...activityBase, type: literal({ adl: true }), side: literal<Side>({ long: true, short: true }), qtyBefore: u64, qtyAfter: u64, markPrice: u64 }),
  force_close: object<Variant<"force_close">>({ ...activityBase, type: literal({ force_close: true }), qty: u64, markPrice: u64 }),
});

// ---------------------------------------------------------------- endpoints

export const api = {
  health: (signal?: AbortSignal) => request("/health", health, { signal }),
  config: (signal?: AbortSignal) => request("/config", config, { signal }),
  state: (signal?: AbortSignal) => request("/state", marketState, { signal }),
  book: (signal?: AbortSignal) => request("/book", book, { signal }),
  markHistory: (limit: number, signal?: AbortSignal) => request(`/history/mark?limit=${limit}`, markHistory, { signal }),
  trades: (limit: number, signal?: AbortSignal) => request(`/history/trades?limit=${limit}`, page(trade), { signal }),
  activity: (owner: string, limit: number, signal?: AbortSignal) => request(`/accounts/${encodeURIComponent(owner)}/activity?limit=${limit}`, page(activity), { signal }),
  fixings: (signal?: AbortSignal) => request("/fixings", array(claim), { signal }),
  fixing: (id: string, signal?: AbortSignal) => request(`/fixings/${encodeURIComponent(id)}`, claim, { signal }),
  /** Test facility: test USDC (and SOL where enabled) for a wallet. Answers 429 with retryAfterSeconds while cooling down. */
  faucet: (owner: string) => request("/faucet", faucetResult, { body: { owner } }),
};

/** URL of a claim's stored document, served by the API. */
export const documentUrl = (id: string) => `${BASE}/fixings/${encodeURIComponent(id)}/document`;
