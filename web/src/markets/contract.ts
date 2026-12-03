// GET /markets, as agreed with the lead on 3 December 2026. The backend adds this type to src/sdk/api-types.ts and the
// decoder to lib/api.ts; until that lands the index shows its loading state and reads nothing else.
// TODO(markets-endpoint): import MarketSummary from "@ballmark/sdk/api-types" and call api.markets once it is on main.
import type { Base58, MarketPhase, PlayerInfo, U64 } from "@ballmark/sdk/api-types";

export interface MarketSummary {
  id: U64;
  address: Base58;
  player: PlayerInfo;
  phase: MarketPhase;
  markPrice: U64;
  oiLong: U64;
  maxOi: U64;
  /** Last indexed mark at or before now − 24 h; null when the index does not cover that time. */
  mark24hAgo: U64 | null;
  /** The opening oracle update, when indexed. */
  opening: { price: U64; blockTime: number } | null;
  /** Sum of qty × price / 1e6 of indexed trades in the last 24 h, in test-USDC E6; null when coverage is incomplete. */
  volume24hUsdc: U64 | null;
  trades24h: number | null;
  /** Unix seconds from which the store has complete history. */
  indexedSince: number | null;
  asOfSlot: number;
}
