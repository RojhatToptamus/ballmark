// The market named in a page's route (/markets/:slug/transfers/:id, /admin/markets/:slug, /admin/proposals/:slug/:id).
// The page selects it for the whole app, as a market's own page does, so its reads, its sections and its decisions all
// use that market.
import { useEffect } from "react";
import { useNetwork } from "../network/NetworkProvider";
import { useMarkets } from "./useMarkets";

export function useRouteMarket(slug: string) {
  const { market, config, selectMarket } = useNetwork();
  const markets = useMarkets();
  const summary = markets.data?.find((m) => m.slug === slug) ?? null;
  const known = summary !== null;
  useEffect(() => { if (known) selectMarket(slug); }, [known, slug, selectMarket]);
  return {
    markets,
    summary,
    /** The list does not name this market. */
    missing: markets.data !== undefined && !known,
    /** The market is selected and its configuration is read: the page can render. */
    ready: known && market === slug && config.data !== undefined,
  };
}
