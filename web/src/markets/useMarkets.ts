// The markets index data: GET /markets, one MarketSummary per market with the indexer's 24-hour figures (null when
// its history does not cover them). The index never pages through history itself and never adds other values.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { useQuery } from "@tanstack/react-query";
import { api, type ApiFailure } from "../lib/api";
import { useNetwork } from "../network/NetworkProvider";

export function useMarkets() {
  const { slowPollMs } = useNetwork();
  return useQuery<MarketSummary[], ApiFailure>({ queryKey: ["markets"], queryFn: ({ signal }) => api.markets(signal), refetchInterval: slowPollMs });
}
