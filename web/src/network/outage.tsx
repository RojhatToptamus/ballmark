// One problem, explained once (DESIGN.md 0.8). When the market service or the RPC node does not answer, every region
// that reads from it fails at the same time. The app frame shows one notice for that outage; the regions keep their
// last values and say nothing more, or show a short title when they have nothing to show.
// The outage is computed once, in the frame (OutageProvider), and read from context. A region's error state must not
// subscribe to the market state itself: a query observer that mounts while the query is in error refetches it, the
// query is pending again, the error state unmounts, and the cycle repeats.
import { createContext, type ReactNode, useContext } from "react";
import { ApiFailure } from "../lib/api";
import { useNetwork } from "./NetworkProvider";
import { useMarketState } from "./queries";

export type OutageSource = "service" | "rpc";

const OutageContext = createContext<OutageSource | null>(null);

function useOutageSource(): OutageSource | null {
  const { config, rpcError } = useNetwork();
  const state = useMarketState();
  if (rpcError) return "rpc";
  if (config.isError && config.error.kind === "unreachable") return "service";
  if (state.isError && state.error.kind === "unreachable") return "service";
  return null;
}

export function OutageProvider({ children }: { children: ReactNode }) {
  return <OutageContext.Provider value={useOutageSource()}>{children}</OutageContext.Provider>;
}

/** The outage the app frame is explaining now, or null. */
export const useOutage = () => useContext(OutageContext);

/** True when the frame's outage notice already explains this error, so the region must not explain it again. */
export function useExplained(error: unknown): boolean {
  const outage = useOutage();
  if (!outage || !error) return false;
  if (error instanceof ApiFailure) return outage === "service" && error.kind === "unreachable";
  return outage === "rpc";
}
