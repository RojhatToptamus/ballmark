import { D, DocPage, N, Note, Section } from "../parts";
import s from "../docs.module.css";

export function Overview() {
  return (
    <DocPage
      title="Ballmark"
      lead="A market on football players' transfer values. You go long or short on a player at 1x. When the player is transferred for an officially disclosed fee, every position is re-priced to that fee."
    >
      <Section id="what-you-trade" title="What you trade">
        <p>
          Each player has one market. Its price, the <strong>mark</strong>, is in millions of US dollars of transfer fee: a mark of{" "}
          <N>5.00</N> means <N>$5 million</N>. One unit of a position is worth the mark in test USDC.
        </p>
        <p>
          A long gains when the mark rises and a short gains when it falls. Positions are 1x: a long of <N>300</N> units at{" "}
          <N>5.00</N> needs <N>1,500</N> test USDC of collateral. If the mark reaches <N>10.00</N>, the position is worth{" "}
          <N>3,000</N>.
        </p>
      </Section>

      <Section id="where-the-price-comes-from" title="Where the price comes from">
        <p>The mark has two sources, and nothing else moves it:</p>
        <ul>
          <li>
            <strong>Trades in the market.</strong> Between transfers, the mark slowly follows the prices at which people trade.{" "}
            <D to="/docs/trading#how-the-mark-moves">How the mark moves</D>
          </li>
          <li>
            <strong>Official transfer fees.</strong> A fee is confirmed on UMA, carried to Solana by Wormhole, and the mark walks to it.{" "}
            <D to="/docs/transfer-fees">Transfer fees</D>
          </li>
        </ul>
        <p>Estimated valuations from websites or models are never used.</p>
      </Section>

      <Section id="compared" title="How it compares">
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.wide}`}>
            <thead>
              <tr>
                <th scope="col" />
                <th scope="col">Typical perpetual future</th>
                <th scope="col">Typical prediction market</th>
                <th scope="col">Ballmark</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Reference price</td>
                <td>An external index, followed through funding payments</td>
                <td>None until the event resolves</td>
                <td>Only official transfer fees, which are rare</td>
              </tr>
              <tr>
                <td>Leverage</td>
                <td>Usually available</td>
                <td>None: you pay the share price</td>
                <td>1x only</td>
              </tr>
              <tr>
                <td>Expiry</td>
                <td>No fixed expiry</td>
                <td>Ends when the event resolves</td>
                <td>No fixed expiry. A transfer re-prices positions and trading continues</td>
              </tr>
              <tr>
                <td>Payout</td>
                <td>Profit and loss as the price moves</td>
                <td>A fixed amount per share for the winning outcome</td>
                <td>Profit and loss as the mark moves, paid from the other side's collateral</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          A transfer does not close the market, but it can close or reduce positions: those without enough collateral are
          liquidated on the way to the fee. <D to="/docs/liquidation">Liquidation and losses</D>
        </p>
      </Section>

      <Section id="status" title="Status">
        <Note kind="testnet" title="A test deployment">
          <p>
            Ballmark runs on Solana devnet and Ethereum Sepolia with test USDC, which has no value. The live market is for a fictional
            player. The programs are not audited and not formally verified. One operator runs the service that keeps the market
            running and holds its admin key. <D to="/docs/protocol#trust">Protocol and trust</D>
          </p>
        </Note>
        <p>
          To try it, follow <D to="/docs/get-started">Get started</D>.
        </p>
      </Section>
    </DocPage>
  );
}
