// Ballmark SDK: browser-safe reads, instruction builders, planning, simulation and the transaction lifecycle for one
// player market, plus a typed client for the guardian API. All amounts are E6 bigints. In a browser, install the
// `buffer` polyfill as globalThis.Buffer before importing this module.
export type * from "./api-types.ts";
export { chainConfig, type ChainConfig } from "./config.ts";
export { accountSeed, derivedAccounts, findTradingAccounts, usdcAccount, isBookOf, isPortfolioOf, bookFilters, portfolioFilters, type TradingAccountKeys } from "./accounts.ts";
export { fetchRestingOrders, orderFromWire, orderToWire, compareOrders, type RestingOrder } from "./book.ts";
export { marketView, portfolioView, ownOrders, freeOrderSlot, readUserSnapshot, type MarketView, type MarketParamsView, type PortfolioView, type PositionView, type OwnOrder, type UserSnapshot } from "./reads.ts";
export { refreshIx, createTradingAccountIxs, depositIxs, withdrawIxs, placeOrderIxs, cancelOrderIxs, fillIxs, type OrderInput, type FillTarget } from "./instructions.ts";
export { planTake, planClose, fillPrice, MAX_FILLS_PER_TRANSACTION, DEFAULT_SLIPPAGE_BPS, type TakeRequest, type TakePlan, type PlannedFill, type MarketContext } from "./planner.ts";
export { previewTake, previewClose, takeIxs, type TradePreview, type SimulatedFill } from "./preview.ts";
export { simulate, sendAndConfirm, keypairSigner, transactionSize, unitsFor, encodeBase58, MAX_COMPUTE_UNITS, MAX_TRANSACTION_BYTES, type WalletSigner, type TxStatus, type Simulation, type SendOptions } from "./transactions.ts";
export { TxFailure, describeFailure, errorCodeName, failureFromError, type FailureKind, type FailureDetails } from "./errors.ts";
export { parseCoreEvents, type CoreEvent } from "./events.ts";
export { E6, mulDivCeil, priceBand, notional, marginFor, tradeFee, spreadAmount, liquidationMarks } from "./math.ts";
export { createApiClient, ApiRequestError, type ApiClient, type PageQuery } from "./api-client.ts";
export { rpcFetch, type RpcFetchOptions } from "./rpc.ts";
export { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, associatedTokenAddress, createAssociatedTokenAccountIx, readTokenAccount } from "./token.ts";
export { FLAG as ORDER_FLAG, MAX_ORDERS } from "../percolator/limit-matcher.ts";
export { STATUS as MARKET_STATUS } from "../percolator/constants.ts";
export { verifyChainConfig, type ConfigCheck } from "./verify.ts";
