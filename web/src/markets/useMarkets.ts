// The markets index data: GET /markets (markets/contract.ts). Until the endpoint is on main the query does not run and
// the index stays in its loading state. It never falls back to client-side paging or to other values.
import { useQuery } from "@tanstack/react-query";
import type { ApiFailure } from "../lib/api";
import { useNetwork } from "../network/NetworkProvider";
import type { MarketSummary } from "./contract";

export function useMarkets() {
  const { slowPollMs } = useNetwork();
  return useQuery<MarketSummary[], ApiFailure>({
    queryKey: ["markets"],
    queryFn: () => Promise.reject(new Error("GET /markets is not available yet")),
    enabled: false,
    refetchInterval: slowPollMs,
  });
}
