// The market a page shows, for the pages that are not a market's own page (portfolio, transfers, operator): every
// market has its own trading account, transfer claims and controls. Selecting one selects it for the whole app.
import { useNetwork } from "../network/NetworkProvider";
import { Dropdown } from "../ui/Dropdown";
import { useMarkets } from "./useMarkets";

export function MarketSelect() {
  const { market, selectMarket, config } = useNetwork();
  const markets = useMarkets().data;
  const current = market ?? config.data?.market.slug;
  if (!markets || markets.length < 2 || !current) return null;
  return (
    <Dropdown<string>
      label="Market"
      prefix="Market:"
      value={current}
      options={markets.map((m) => ({ value: m.slug, label: m.player.name, text: m.player.name }))}
      onChange={(slug) => selectMarket(slug)}
    />
  );
}
