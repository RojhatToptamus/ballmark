// What runs where. The generated drawing on wide columns; on narrow ones the same content as three stacked lists,
// because a scaled-down drawing would make its text unreadable.
import dark from "../../../../docs/diagrams/out/architecture-dark.svg";
import light from "../../../../docs/diagrams/out/architecture-light.svg";
import { Generated } from "./Generated";
import s from "./diagrams.module.css";

const ALT =
  "Architecture. Off-chain: the guardian service, the web app, the trader's wallet and the test agents. On Ethereum " +
  "Sepolia: Ballmark's TransferFeeOracle asserts a transfer fee on UMA's Optimistic Oracle V3 and publishes the " +
  "settled fee to the Wormhole core contract. On Solana devnet: the Wormhole core program verifies the signed " +
  "message, FixingFeed holds the target price, and EwmaOracle updates the mark in the Percolator core. Traders and " +
  "the test agents place orders in the LimitMatcher and take orders through the Percolator core, which fills them " +
  "from the LimitMatcher's order books.";

const LISTS = [
  { title: "Off-chain", items: [["Web app", "Builds each transaction. You sign it in your wallet."], ["Trader's wallet", "Signs every order, trade and withdrawal."], ["Guardian service", "The operator's service: cranks, keeper, relay, opening auction, API."], ["Test agents", "The test market maker and the activity bots. They place ordinary orders, like any trader."]] },
  { title: "Solana devnet", items: [["Percolator core", "Collateral, trades, margin, PnL, liquidation."], ["LimitMatcher", "Each trader's order book."], ["EwmaOracle", "Computes every mark update."], ["FixingFeed", "Holds the verified fee that the mark walks to."], ["Wormhole core", "Verifies the Wormhole Guardians' signatures."]] },
  { title: "Ethereum Sepolia", items: [["TransferFeeOracle", "Ballmark's contract: asserts a fee on UMA, publishes a settled one."], ["Optimistic Oracle V3", "UMA: challenge period, disputes and vote."], ["Wormhole core", "Sends the message that the Wormhole Guardians sign."]] },
];

function Lists() {
  return (
    <div className={s.archList}>
      {LISTS.map((z) => (
        <div key={z.title} className={s.archZone}>
          <p className={s.zoneTitleHtml}>{z.title}</p>
          <dl className={s.archItems}>
            {z.items.map(([t, d]) => (
              <div key={t}>
                <dt>{t}</dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

export function Architecture() {
  return <Generated light={light} dark={dark} width={1160} height={664} alt={ALT} min={560} fallback={<Lists />} />;
}
