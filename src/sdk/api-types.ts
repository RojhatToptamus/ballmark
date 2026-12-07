// Wire format of the guardian HTTP API. The server (`src/guardian/api.ts`), the browser SDK and the web app share
// these types. Change them only together, in one commit.
//
// Conventions:
//  - Integer amounts are decimal strings in E6 fixed point: prices (1.000000 = USD 1 million of transfer fee),
//    position quantities (units) and test-USDC amounts (6 decimals). Never JavaScript numbers.
//  - Public keys and signatures are base58 strings.
//  - Slots are numbers. `blockTime` is Unix seconds as reported by the cluster, null when it is not known.
//  - Server timestamps (`at`, `proposedAt`, ...) are ISO 8601 strings.
//  - A failed request answers with a non-2xx status and an `ApiError` body.
//  - Lists are newest first. They take `?limit=` and `?before=<cursor>`; `nextBefore` is null on the last page.

export type Base58 = string;
/** Non-negative integer as a decimal string. */
export type U64 = string;
/** Signed integer as a decimal string. */
export type I64 = string;
export type Cluster = "localnet" | "devnet" | "custom";
export type Side = "long" | "short";

export interface ApiError { error: string }

/** One page of a newest-first list. Pass `nextBefore` as `?before=` to read the next page. */
export interface Page<T> { items: T[]; nextBefore: string | null }

// ---------------------------------------------------------------- GET /health

export interface Health {
  /** False when the guardian loop or the indexer has not made progress recently. */
  ok: boolean;
  cluster: Cluster;
  /** Latest slot the guardian read from its RPC endpoint. */
  slot: number;
  /** The endpoint level each of the guardian's connections uses now: "primary", "secondary" or "public". `loop`: the
   *  loop, the keeper, the faucet and their transactions; `indexer`; `api`: the API reads. Absent from older guardians. */
  rpc?: { loop: string; indexer: string; api: string };
  guardian: { lastTickAt: string | null; lastTickSlot: number | null; lastError: string | null };
  indexer: { lastSlot: number | null; lagSlots: number | null; lastError: string | null };
}

// ---------------------------------------------------------------- GET /health/ops  (200 when ok, 503 otherwise)

/** What the operator must act on, by category only (the route is public): no amounts, addresses or identifiers. */
export type OpsProblem = "guardian_sol_low" | "relay_eth_low" | "oracle_stale" | "claim_review_long" | "claim_delivery_late" | "figures_unavailable";
export interface OpsHealth {
  ok: boolean;
  problems: { code: OpsProblem; message: string }[];
}

// ---------------------------------------------------------------- GET /config

/** Everything a browser needs to read and trade this deployment. Contains no secret. */
export interface PublicConfig {
  cluster: Cluster;
  /** RPC endpoint for browsers. It can differ from the endpoint the guardian uses. */
  rpcUrl: string;
  programs: { percolator: Base58; limitMatcher: Base58 };
  dex: Base58;
  /** Test-USDC mint and the Dex vault that holds all collateral. */
  mint: Base58;
  mintDecimals: number;
  vault: Base58;
  market: {
    /** The market's key in app URLs and API routes (MarketSummary.slug). */
    slug: string;
    address: Base58;
    id: U64;
    /** Public key of the guardian's oracle authority. */
    oracleAuthority: Base58;
    player: PlayerInfo;
    params: MarketParams;
  };
  /** Nominal open-interest cap in test USDC. The guardian sets maxOi (units) = cap / mark. */
  oiCapUsdc: U64;
  faucet: FaucetInfo;
  /** Accounts the operator runs on this market (a test market maker, activity bots), disclosed so that their fills can be
   *  labeled. Absent from older guardians. */
  operatorAccounts?: OperatorAccount[];
  /** Self-service transfer fees: on a demo market the guardian submits proposals to UMA itself. */
  transfers?: TransferRulesInfo;
  /** Where verified transfer fees come from (docs/ORACLE.md). Absent from guardians before the on-chain oracle. */
  oracle?: OracleInfo;
}

/** An account the operator runs, with what it is for. Written by the operator's agents to BALLMARK_DATA/agents/operator-accounts.json. */
export interface OperatorAccount { wallet: Base58; label: string; role: "market-maker" | "activity-bot"; purpose: string }
/** `autoSubmit`: proposals go to UMA without an operator decision, if the fee is between `minFeeBps` and `maxFeeBps`
 *  of the mark (10,000 = the mark), no other fee is on its way, and `cooldownSeconds` have passed since the last fixing. */
/** The operator's switch for self-service transfer fees, as stored. */
export interface DemoSwitch { enabled: boolean; changedAt: string | null; changedBy: string | null }
/** GET /admin/demo-transfers (operator session): the switch, the fixed limits and the usage against them. `active`: the
 *  switch is on and the player is fictional. `relay`: the guardian has an EVM connection. Wei as integer strings. */
export interface DemoTransfersState extends DemoSwitch {
  fictional: boolean; active: boolean; relay: boolean;
  limits: { maxPerDay: number; maxWeiPerDay: U64; maxOpenBonds: number; minFeeBps: number; maxFeeBps: number; cooldownSeconds: number };
  usage: { submissions24h: number; weiSpent24h: U64; openBonds: number };
}

export interface TransferRulesInfo { autoSubmit: boolean; minFeeBps: number; maxFeeBps: number; cooldownSeconds: number }

/** The on-chain oracle of the market and the EVM contract its feed accepts fees from. Addresses only. */
export interface OracleInfo {
  /** EwmaOracle program. The market's oracle authority is an address of this program: no key sets the mark. */
  oracleProgram: Base58;
  feedProgram: Base58;
  /** The feed account that holds the last verified fee. */
  feed: Base58;
  /** Wormhole core program on Solana that verifies the signed messages. */
  wormholeProgram: Base58;
  /** Wormhole chain id of the EVM chain the fees come from (10002: Sepolia). */
  emitterChain: number;
  /** TransferFeeOracle contract on that chain, 0x and 40 hex digits. Its fees are asserted on UMA's Optimistic Oracle V3. */
  transferFeeOracle: string;
}

/** Facts about the player that the deployment was configured with. Never an estimated valuation. */
export interface PlayerInfo {
  name: string; club: string | null; position: string | null;
  /** True for a made-up player of a test market. Deployment records written before this field existed read as false. */
  fictional: boolean;
}

export interface MarketParams {
  imBps: number;
  mmBps: number;
  minMm: U64;
  tradeFeeBps: number;
  liqFeeBps: number;
  /** Trades must execute within mark ± maxMoveBps. */
  maxMoveBps: number;
  /** Price-impact fee rate (core patch C5 reuses maxInsDrawBps for it). */
  impactFeeBps: number;
  maxStalenessSlots: number;
  exitWindowSlots: number;
  /** Decay window of the premium average (the market's funding config). The guardian's follower moves the mark by at
   *  most premium × min(slots since the last update, window) / window per update, so at most the band per window. */
  premiumDecaySlots: number;
}

/** Test facility only: free test USDC (and SOL where enabled) for a wallet. */
export interface FaucetInfo { enabled: boolean; usdc: U64; solLamports: U64; cooldownSeconds: number }

// ---------------------------------------------------------------- GET /markets  → MarketSummary[]

/** One market for the markets index. Today the list has one entry: this deployment's market. Chain fields are read
 *  at `asOfSlot`; the other fields come from the guardian's indexed history and are null when that history is not
 *  complete for them (never partial sums). */
export interface MarketSummary {
  /** The market's key in app URLs (/markets/<slug>) and in the API's market routes (/m/<slug>/state and so on). */
  slug: string;
  id: U64; address: Base58; player: PlayerInfo; phase: MarketPhase;
  markPrice: U64; oiLong: U64; maxOi: U64;
  /** last indexed mark at or before now − 24 h; null when the index does not cover that time */
  mark24hAgo: U64 | null;
  /** the opening oracle update, when indexed */
  opening: { price: U64; blockTime: number } | null;
  /** sum of qty × price / 1e6 of indexed trades in the last 24 h; null when coverage is incomplete */
  volume24hUsdc: U64 | null;
  trades24h: number | null;
  /** The part of the 24-hour volume and trades in which both sides are disclosed operator accounts (simulated
   *  activity, see PublicConfig.operatorAccounts). Users' activity is the total minus this. null when the total is null;
   *  absent from older guardians. */
  simulated24h?: { volumeUsdc: U64; trades: number } | null;
  /** The mark over the last 24 h for a sparkline, oldest first, at most 48 points (`t` unix seconds, `p` price): the
   *  last indexed mark of each 30-minute bucket (buckets without a mark are left out), after a starting point when
   *  there is room: the opening for a market younger than 24 h, or the mark at the window's start. Marks before the
   *  opening are left out. null when the index does not cover the window; empty before the opening. */
  mark24h: { t: number; p: U64 }[] | null;
  /** unix seconds from which the store has complete history */
  indexedSince: number | null;
  asOfSlot: number;
}

// ---------------------------------------------------------------- GET /state

/** FIXING_CARRYING: a verified transfer fee is in the market's feed and the mark is walking to it; new positions are
 *  off. FIXING_UNDER_REVIEW and FIXING_APPROVED are not used any more: while an assertion waits on UMA the market is
 *  OPEN (see `activeClaimId`). RETIRED: the operator retired the test market: new positions are off for good, and
 *  holders can still close their positions and withdraw. */
export type MarketPhase =
  | "PRE_OPENING" | "OPEN" | "FIXING_UNDER_REVIEW" | "FIXING_APPROVED" | "FIXING_CARRYING" | "DEFICIT"
  | "WIND_DOWN" | "RESOLVED" | "TOMBSTONED" | "RETIRED";

export interface MarketState {
  slot: number;
  phase: MarketPhase;
  markPrice: U64;
  band: PriceBand;
  premiumE6: I64;
  lastOracleSlot: number;
  /** Slots since the last oracle update. Trades fail (oracleStale) once it exceeds maxStalenessSlots. */
  oracleAgeSlots: number;
  oiLong: U64;
  oiShort: U64;
  maxOi: U64;
  /** ADL indices, 1e9 = no reduction. Position size = rawBasis × index / 1e9. */
  adlLong: U64;
  adlShort: U64;
  deficitMode: boolean;
  /** The claim the guardian is acting on (UNDER_REVIEW, APPROVED or CARRYING). A PROPOSED claim does not count. */
  activeClaimId: string | null;
}

/** Inclusive execution band around the mark. */
export interface PriceBand { low: U64; high: U64 }

// ---------------------------------------------------------------- GET /book

/** A resting LimitMatcher order. Orders live in personal books and do not reserve collateral, so a fill can still
 *  fail when the maker lacks margin at execution time. */
export interface BookOrder {
  /** The maker's LimitMatcher book account and the portfolio it trades for. */
  book: Base58;
  owner: Base58;
  portfolio: Base58;
  /** Slot of the order inside its book, 0..7. */
  index: number;
  side: "bid" | "ask";
  price: U64;
  /** Remaining quantity. */
  qty: U64;
  flags: number;
  /** 0 = no expiry. */
  expirySlot: number;
}

/** All live orders of this market: books of other markets, paused books and expired orders are left out.
 *  Sorted by price, highest first. */
export interface BookSnapshot { slot: number; markPrice: U64; band: PriceBand; orders: BookOrder[] }

// ---------------------------------------------------------------- GET /accounts/:owner

/** Ballmark accounts of one wallet; null when not created yet. Clients read balances from chain themselves. */
export interface TradingAccounts { owner: Base58; portfolio: Base58 | null; book: Base58 | null; usdcAccount: Base58 }

// ---------------------------------------------------------------- GET /portfolio/:address

/** One portfolio as the guardian reads it from chain. The web app reads its own portfolio directly; this endpoint
 *  is the cross-check of acceptance criterion 1 in FRONTEND_PLAN.md. */
export interface PortfolioSummary {
  address: Base58;
  owner: Base58;
  capital: U64;
  lockedMm: U64;
  /** capital + lockedMm */
  equity: U64;
  initialMargin: U64;
  maintenanceMargin: U64;
  /** min(capital, equity − initialMargin), never negative. */
  withdrawable: U64;
  side: "flat" | Side;
  /** Position size after ADL: rawBasis × adlIndex / 1e9. */
  qty: U64;
  pendingProfit: I64;
  lastRefreshSlot: number;
}

// ---------------------------------------------------------------- GET /history/mark?since=<slot>&limit=<n>

export type OracleUpdateKind = "opening" | "follow" | "heartbeat" | "carry" | "unknown";

/** One confirmed oracle update of the mark. */
export interface MarkPoint { slot: number; blockTime: number | null; price: U64; kind: OracleUpdateKind; signature: Base58 }

/** Oldest first, for charting. With `since`, only points after that slot; otherwise the latest `limit` points. */
export interface MarkHistory { points: MarkPoint[] }

// ---------------------------------------------------------------- GET /history/trades?limit=&before=  → Page<Trade>

export interface TradeParty { owner: Base58; portfolio: Base58 }

/** One fill, as emitted by the core program's trade event. */
export interface Trade {
  /** `${signature}:${sequence of the fill inside the transaction}` */
  id: string;
  signature: Base58;
  slot: number;
  blockTime: number | null;
  /** Side of the taker, who filled the maker's resting order. */
  takerSide: "buy" | "sell";
  qty: U64;
  price: U64;
  markPrice: U64;
  taker: TradeParty;
  maker: TradeParty;
  /** Fees the taker paid, when the indexer can derive them exactly; null otherwise. */
  fees: { trade: U64; impact: U64 } | null;
}

// ---------------------------------------------------------------- GET /accounts/:owner/activity  → Page<Activity>

interface ActivityBase { id: string; signature: Base58 | null; slot: number; blockTime: number | null }

export type Activity = ActivityBase & (
  | { type: "account_created"; portfolio: Base58; book: Base58 | null }
  | { type: "faucet"; usdc: U64; solLamports: U64 }
  | { type: "deposit"; amount: U64; capitalAfter: U64 }
  | { type: "withdraw"; amount: U64; capitalAfter: U64 }
  | { type: "order_placed"; side: "bid" | "ask"; price: U64; qty: U64; index: number }
  /** `index` null = all orders cancelled. */
  | { type: "order_cancelled"; index: number | null }
  /** `side` is this wallet's side of the fill. */
  | { type: "trade"; role: "taker" | "maker"; side: "buy" | "sell"; qty: U64; price: U64; markPrice: U64; fees: { trade: U64; impact: U64 } | null }
  /** `qtyKind` "units": `qty` is the position size. "raw": `qty` is the raw basis closed, before the ADL index, because
   *  the guardian did not send the liquidation (or it did not execute as simulated); the size in units is not known. */
  | { type: "liquidation"; qty: U64; qtyKind: "units" | "raw"; fee: U64; shortfall: U64; markPrice: U64 }
  /** Auto-deleveraging changed this wallet's position without a transaction of its own. */
  | { type: "adl"; side: Side; qtyBefore: U64; qtyAfter: U64; markPrice: U64 }
  | { type: "force_close"; qty: U64; markPrice: U64 }
);

// ---------------------------------------------------------------- GET /events?limit=&before=  → Page<MarketEvent>

interface EventBase {
  id: string;
  /** Server time when the guardian recorded the event. */
  at: string;
  slot: number;
  signature: Base58 | null;
  /** One plain-English sentence for logs and timelines. */
  message: string;
}

export type MarketEvent = EventBase & (
  | { type: "market_opened"; price: U64; matchedQty: U64 }
  | { type: "oi_cap_changed"; maxOi: U64 }
  /** `qtyKind` as in the activity entry. */
  | { type: "liquidation"; owner: Base58; portfolio: Base58; qty: U64; qtyKind: "units" | "raw"; fee: U64; shortfall: U64; markPrice: U64 }
  | { type: "adl"; side: Side; closedQty: U64; indexBefore: U64; indexAfter: U64 }
  | { type: "fixing"; claimId: string; status: ClaimStatus; feeUsd: U64 }
  | { type: "deficit"; stage: "started" | "wind_down" | "reset_done" }
  | { type: "guardian"; level: "info" | "warning" }
);

// ---------------------------------------------------------------- /fixings

export type ClaimStatus = "PROPOSED" | "UNDER_REVIEW" | "APPROVED" | "CARRYING" | "DONE" | "REJECTED";

/** A transfer fixing claim as published. The stored file path stays on the server. */
export interface TransferClaimView {
  id: string;
  player: string;
  /** Fixed, guaranteed fee in whole US dollars, without VAT and contingent bonuses. Equals the target mark in E6. */
  feeUsd: U64;
  /** Where the filing was published, e.g. "KAP", "CMVM", "Borsa Italiana". */
  source: string;
  proposer: string;
  proposedAt: string;
  /** The official document as downloaded at proposal time. GET /fixings/:id/document serves it. */
  document: { url: string | null; sha256: string; bytes: number; contentType: string; fetchedAt: string };
  status: ClaimStatus;
  history: { at: string; status: ClaimStatus; by: string; note?: string }[];
  execution: { fromMark: U64 | null; startedSlot: number | null; finishedSlot: number | null; steps: number | null } | null;
  /** Submitted by the guardian on its own (self-service on a demo market). Absent from older guardians. */
  selfService?: boolean;
  /** The assertion on UMA's Optimistic Oracle, once the claim was submitted; null for a proposal. Times in unix seconds. */
  uma: { assertionId: string; asserter: string; assertedAt: number; challengeEndsAt: number; txHash: string; block: number;
    disputed: boolean; wormholeSequence: string | null; delivered: boolean } | null;
}

/** POST /fixings (anyone). A proposal alone changes nothing on-chain. */
export interface ProposalInput {
  player: string;
  feeUsd: U64;
  source: string;
  proposer: string;
  documentUrl?: string;
  documentBase64?: string;
  documentContentType?: string;
}

/** POST /fixings/:id/{review,approve,reject}: needs the operator's session cookie. The claim history records
 *  "operator" as `by`. */
export interface DecisionInput { note?: string }

// ---------------------------------------------------------------- operator sign-in

/** POST /auth/login. On success the answer sets an HttpOnly session cookie (SameSite=Strict, 1 hour). A wrong
 *  username or password gives 401 without saying which; after 5 failed attempts from one address, 429 with
 *  `retry-after` and `retryAfterSeconds` for 15 minutes. */
export interface LoginInput { username: string; password: string }
/** Answer of POST /auth/login, POST /auth/logout and GET /auth/session. The sign-in routes and the operator routes
 *  (POST /fixings/:id/{review,approve,reject}, POST /admin/open) send no CORS headers and refuse requests from
 *  another origin (403). Without a session the operator routes answer 401. */
export interface AuthSession {
  signedIn: boolean;
  /** Set when signed in. */
  username?: string;
  /** When the session ends (ISO 8601); set when signed in. */
  expiresAt?: string;
}

// ---------------------------------------------------------------- GET /auction

/** Opening auction. Before the opening, users rest orders; the admin opens at the uniform price that maximizes
 *  matched quantity. */
export interface AuctionState {
  preOpening: boolean;
  /** Price at which the market would open now; null when bids and asks do not cross. */
  indicativePrice: U64 | null;
  matchedQty: U64;
  bidQty: U64;
  askQty: U64;
  /** Set once the market has opened. */
  openingPrice: U64 | null;
  /** The operator may open at the current mark now (no crossing orders; a fictional market, or a reopening after a
   *  deficit reset). Absent from older guardians. */
  atMarkAllowed?: boolean;
}

// ---------------------------------------------------------------- POST /faucet

export interface FaucetRequest { owner: Base58 }
/** Why a grant includes no SOL: SOL is off on this deployment, the wallet received SOL before, it holds enough SOL,
 *  the hourly cap of SOL grants is reached, or the admin balance is at its reserve. */
export type FaucetSolSkipped = "disabled" | "already_received" | "wallet_has_sol" | "hourly_cap" | "admin_reserve";
export interface FaucetResult {
  signatures: Base58[];
  usdc: U64;
  solLamports: U64;
  /** Null when the grant includes SOL. */
  solSkipped: FaucetSolSkipped | null;
}
/** Body of the 429 answer. */
export interface FaucetCooldown extends ApiError { retryAfterSeconds: number }
