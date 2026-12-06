// Client for the guardian HTTP API. The wire format is the shared contract in src/sdk/api-types.ts; every
// answer is decoded against it before use.
import type {
  Activity, AuctionState, AuthSession, BookOrder, BookSnapshot, ClaimStatus, Cluster, DecisionInput, FaucetInfo, FaucetResult,
  FaucetSolSkipped, Health, MarketEvent, MarketParams, MarketPhase, MarketState, MarketSummary, MarkHistory, MarkPoint, OracleInfo, OracleUpdateKind,
  DemoTransfersState, OperatorAccount, Page, PlayerInfo, PriceBand, ProposalInput, PublicConfig, Side, Trade, TradeParty, TransferClaimView, TransferRulesInfo,
} from "@ballmark/sdk/api-types";
import { array, base58, bool, DecodeError, type Decoder, evmAddress, i64, int, isoDate, literal, nullable, object, optional, str, tagged, u64 } from "./decode";

/** Base URL of the guardian API. The dev server forwards /api to the guardian (see vite.config.ts). */
const BASE = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

/** A production build talks to a market service on another host only over https. */
export const apiAddressProblem: string | null =
  import.meta.env.PROD && /^http:\/\//i.test(BASE) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(BASE)
    ? "This build is set to reach the market service without https, so it does not connect."
    : null;

export type ApiFailureKind = "unreachable" | "http" | "invalid";

export class ApiFailure extends Error {
  constructor(
    readonly kind: ApiFailureKind,
    readonly path: string,
    message: string,
    readonly status?: number,
    /** Set on a 429 answer: when the request may be repeated. */
    readonly retryAfterSeconds?: number,
    /** The guardian's own reason for refusing the request, when it gave one. */
    readonly reason?: string,
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

interface RequestInit { signal?: AbortSignal; body?: unknown; method?: "PATCH" }

/** Reads must answer within 10 s. Writes get 60 s: a proposal makes the guardian download the document. */
const READ_TIMEOUT_MS = 10_000;
const WRITE_TIMEOUT_MS = 60_000;

/** One call of the guardian API (or of a service behind the same proxy, such as /agents): JSON in and out, decoded by
 *  `decode`. Without a body it is a GET, with one a POST, unless `init.method` says otherwise. */
export async function request<T>(path: string, decode: Decoder<T>, init: RequestInit = {}): Promise<T> {
  let res: Response;
  // A guardian that does not answer within the limit counts as unreachable; the caller's own abort is passed on.
  const limit = AbortSignal.timeout(init.body === undefined ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  try {
    res = await fetch(BASE + path, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit,
      // the operator's session cookie (HttpOnly) goes to the app's own origin only
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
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
    throw new ApiFailure("http", path, reason ?? `The guardian API answered ${path} with HTTP ${res.status}.`, res.status, retry, reason ?? undefined);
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
  DEFICIT: true, WIND_DOWN: true, RESOLVED: true, TOMBSTONED: true, RETIRED: true,
});
const claimStatus = literal<ClaimStatus>({ PROPOSED: true, UNDER_REVIEW: true, APPROVED: true, CARRYING: true, DONE: true, REJECTED: true });
const band = object<PriceBand>({ low: u64, high: u64 });

const health = object<Health>({
  ok: bool,
  cluster,
  slot: int,
  rpc: optional(object<NonNullable<Health["rpc"]>>({ loop: str, indexer: str, api: str })),
  guardian: object<Health["guardian"]>({ lastTickAt: nullable(isoDate), lastTickSlot: nullable(int), lastError: nullable(str) }),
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
    slug: str,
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
  operatorAccounts: optional(array(object<OperatorAccount>({ wallet: base58, label: str, role: literal({ "market-maker": true, "activity-bot": true }), purpose: str }))),
  transfers: optional(object<TransferRulesInfo>({ autoSubmit: bool, minFeeBps: int, maxFeeBps: int, cooldownSeconds: int })),
  oracle: optional(object<OracleInfo>({
    oracleProgram: base58, feedProgram: base58, feed: base58, wormholeProgram: base58, emitterChain: int,
    transferFeeOracle: evmAddress,
  })),
});

const demoTransfers = object<DemoTransfersState>({
  enabled: bool, changedAt: nullable(isoDate), changedBy: nullable(str), fictional: bool, active: bool, relay: bool,
  limits: object<DemoTransfersState["limits"]>({ maxPerDay: int, maxWeiPerDay: u64, maxOpenBonds: int, minFeeBps: int, maxFeeBps: int, cooldownSeconds: int }),
  usage: object<DemoTransfersState["usage"]>({ submissions24h: int, weiSpent24h: u64, openBonds: int }),
});

const marketSummary = object<MarketSummary>({
  slug: str, id: u64, address: base58, player: object<PlayerInfo>({ name: str, club: nullable(str), position: nullable(str), fictional: bool }), phase,
  markPrice: u64, oiLong: u64, maxOi: u64, mark24hAgo: nullable(u64), opening: nullable(object<NonNullable<MarketSummary["opening"]>>({ price: u64, blockTime: int })),
  volume24hUsdc: nullable(u64), trades24h: nullable(int),
  simulated24h: optional(nullable(object<{ volumeUsdc: string; trades: number }>({ volumeUsdc: u64, trades: int }))), mark24h: nullable(array(object<{ t: number; p: string }>({ t: int, p: u64 }))), indexedSince: nullable(int), asOfSlot: int,
});

const authSession = object<AuthSession>({ signedIn: bool, username: optional(str), expiresAt: optional(isoDate) });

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
  id: str, player: str, feeUsd: u64, source: str, proposer: str, proposedAt: isoDate,
  document: object<Claim["document"]>({ url: nullable(str), sha256: str, bytes: int, contentType: str, fetchedAt: isoDate }),
  status: claimStatus,
  history: array(object<Claim["history"][number]>({ at: isoDate, status: claimStatus, by: str, note: optional(str) })),
  execution: nullable(object<NonNullable<Claim["execution"]>>({ fromMark: nullable(u64), startedSlot: nullable(int), finishedSlot: nullable(int), steps: nullable(int) })),
  selfService: optional(bool),
  uma: nullable(object<NonNullable<Claim["uma"]>>({ assertionId: str, asserter: str, assertedAt: int, challengeEndsAt: int, txHash: str, block: int, disputed: bool, wormholeSequence: nullable(str), delivered: bool })),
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

type EventVariant<K extends MarketEvent["type"]> = Extract<MarketEvent, { type: K }>;
const eventBase = { id: str, at: isoDate, slot: int, signature: nullable(base58), message: str };
const marketEvent = tagged<MarketEvent>({
  market_opened: object<EventVariant<"market_opened">>({ ...eventBase, type: literal({ market_opened: true }), price: u64, matchedQty: u64 }),
  oi_cap_changed: object<EventVariant<"oi_cap_changed">>({ ...eventBase, type: literal({ oi_cap_changed: true }), maxOi: u64 }),
  liquidation: object<EventVariant<"liquidation">>({
    ...eventBase, type: literal({ liquidation: true }), owner: base58, portfolio: base58, qty: u64, qtyKind: literal({ units: true, raw: true }), fee: u64, shortfall: u64, markPrice: u64,
  }),
  adl: object<EventVariant<"adl">>({ ...eventBase, type: literal({ adl: true }), side: literal<Side>({ long: true, short: true }), closedQty: u64, indexBefore: u64, indexAfter: u64 }),
  fixing: object<EventVariant<"fixing">>({ ...eventBase, type: literal({ fixing: true }), claimId: str, status: claimStatus, feeUsd: u64 }),
  deficit: object<EventVariant<"deficit">>({ ...eventBase, type: literal({ deficit: true }), stage: literal({ started: true, wind_down: true, reset_done: true }) }),
  guardian: object<EventVariant<"guardian">>({ ...eventBase, type: literal({ guardian: true }), level: literal({ info: true, warning: true }) }),
});

const auction = object<AuctionState>({ preOpening: bool, indicativePrice: nullable(u64), matchedQty: u64, bidQty: u64, askQty: u64, openingPrice: nullable(u64), atMarkAllowed: optional(bool) });

// ---------------------------------------------------------------- endpoints

const pageQuery = (limit: number, before: string | undefined) => `limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ""}`;

// "approve" does not exist any more: UMA decides (the API answers 409).
export type Decision = "review" | "reject";

/** The path of a market's route: under /m/<slug>/, or without the prefix for the guardian's default market (null). */
const at = (market: string | null, path: string) => (market === null ? path : `/m/${encodeURIComponent(market)}${path}`);

/** The market-scoped calls take the market's slug first (null: the default market). */
export const api = {
  health: (signal?: AbortSignal) => request("/health", health, { signal }),
  markets: (signal?: AbortSignal) => request("/markets", array(marketSummary), { signal }),
  config: (market: string | null, signal?: AbortSignal) => request(at(market, "/config"), config, { signal }),
  state: (market: string | null, signal?: AbortSignal) => request(at(market, "/state"), marketState, { signal }),
  book: (market: string | null, signal?: AbortSignal) => request(at(market, "/book"), book, { signal }),
  /** The latest `limit` points, or with `since` the first `limit` points after that slot; oldest first. */
  markHistory: (market: string | null, q: { limit: number; since?: number }, signal?: AbortSignal) =>
    request(at(market, `/history/mark?limit=${q.limit}${q.since === undefined ? "" : `&since=${q.since}`}`), markHistory, { signal }),
  trades: (market: string | null, limit: number, before?: string, signal?: AbortSignal) => request(at(market, `/history/trades?${pageQuery(limit, before)}`), page(trade), { signal }),
  activity: (market: string | null, owner: string, limit: number, before?: string, signal?: AbortSignal) =>
    request(at(market, `/accounts/${encodeURIComponent(owner)}/activity?${pageQuery(limit, before)}`), page(activity), { signal }),
  events: (market: string | null, limit: number, before?: string, signal?: AbortSignal) => request(at(market, `/events?${pageQuery(limit, before)}`), page(marketEvent), { signal }),
  auction: (market: string | null, signal?: AbortSignal) => request(at(market, "/auction"), auction, { signal }),
  /** The latest FIXINGS_LIMIT claims, oldest first (the API's maximum; its default is 100). */
  fixings: (market: string | null, signal?: AbortSignal) => request(at(market, `/fixings?limit=${FIXINGS_LIMIT}`), array(claim), { signal }),
  fixing: (market: string | null, id: string, signal?: AbortSignal) => request(at(market, `/fixings/${encodeURIComponent(id)}`), claim, { signal }),
  /** Anyone may propose. A proposal changes nothing on-chain. */
  propose: (market: string | null, input: ProposalInput) => request(at(market, "/fixings"), claim, { body: input }),
  /** Operator sign-in: the guardian sets an HttpOnly session cookie; this app never sees it. */
  session: (signal?: AbortSignal) => request("/auth/session", authSession, { signal }),
  login: (username: string, password: string) => request("/auth/login", authSession, { body: { username, password } }),
  logout: () => request("/auth/logout", authSession, { body: {} }),
  /** Operator decisions; the guardian checks the session. */
  decide: (market: string | null, id: string, decision: Decision, input: DecisionInput) => request(at(market, `/fixings/${encodeURIComponent(id)}/${decision}`), claim, { body: input }),
  /** Self-service transfer fees (operator session): the switch, the limits and the usage. */
  demoTransfers: (market: string | null, signal?: AbortSignal) => request(at(market, "/admin/demo-transfers"), demoTransfers, { signal }),
  setDemoTransfers: (market: string | null, enabled: boolean) => request(at(market, "/admin/demo-transfers"), demoTransfers, { body: { enabled } }),
  openMarket: (market: string | null, atMark = false) => request(at(market, "/admin/open"), marketState, { body: atMark ? { atMark: true } : {} }),
  /** Retire a test market (operator session): wind-down, then every remaining position closes at the mark. */
  retireMarket: (market: string | null) => request(at(market, "/admin/retire"), marketState, { body: {} }),
  /** Test facility: test USDC (and SOL where enabled) for a wallet. Answers 429 with retryAfterSeconds while cooling down. */
  faucet: (owner: string) => request("/faucet", faucetResult, { body: { owner } }),
};

/** URL of a claim's stored document, served by the API. */
/** The most claims GET /fixings returns in one answer. */
export const FIXINGS_LIMIT = 500;

export const documentUrl = (market: string | null, id: string) => `${BASE}${at(market, `/fixings/${encodeURIComponent(id)}/document`)}`;
