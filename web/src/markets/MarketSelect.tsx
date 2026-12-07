// The market a page shows, for the pages that are not a market's own page (portfolio, transfers): every market has its
// own trading account and transfer claims. Selecting one selects it for the whole app. The trigger keeps the width of
// the longest player name, so nothing beside it moves when the market changes.
import { Avatar } from "../identity/Avatar";
import { useNetwork } from "../network/NetworkProvider";
import { Dropdown } from "../ui/Dropdown";
import { useMarkets } from "./useMarkets";

/** The slug of the market the app shows: the selected one, else the guardian's default market. */
export function useCurrentMarket(): string | null {
  const { market, config } = useNetwork();
  return market ?? config.data?.market.slug ?? null;
}

export function MarketSelect({ size = "sm" }: { size?: "sm" | "md" }) {
  const { selectMarket } = useNetwork();
  const current = useCurrentMarket();
  const markets = useMarkets().data;
  if (!markets || markets.length < 2 || !current) return null;
  return (
    <Dropdown<string>
      label="Market"
      prefix="Market:"
      size={size}
      value={current}
      options={markets.map((m) => ({ value: m.slug, label: <><Avatar marketId={m.slug} size="xs" />{m.player.name}</>, text: m.player.name }))}
      onChange={(slug) => selectMarket(slug)}
    />
  );
}
