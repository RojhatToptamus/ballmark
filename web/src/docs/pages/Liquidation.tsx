import { AdlDiagram } from "../diagrams/AdlDiagram";
import { LevelsChart } from "../diagrams/LevelsChart";
import { BEN, CEM, DEFICIT, FIXING } from "../scenario";
import { D, DocPage, Figure, Formula, N, Note, Section, mark, usd } from "../parts";
import s from "../docs.module.css";

export function Liquidation() {
  return (
    <DocPage title="Liquidation and losses" lead="When a position can be closed or reduced without its owner, and when a profit is paid less than in full.">
      <Section id="liquidation" title="Liquidation">
        <p>
          A position can be liquidated when its equity falls below the maintenance margin, <N>20%</N> of its value at the mark.
          The core program allows two ways, and anyone can send either:
        </p>
        <ul>
          <li>
            <strong>Takeover.</strong> Another trader takes the position over at the mark. Nobody runs takeovers today.
          </li>
          <li>
            <strong>Close at the mark.</strong> The position is closed without a counterparty, and the other side shrinks to match (
            <D to="#adl">auto-deleveraging</D>). The operator's keeper liquidates this way after every mark change.
          </li>
        </ul>
        <p>The liquidated trader pays a fee of <N>1%</N> of the position's value to whoever liquidates.</p>
      </Section>

      <Section id="levels" title="Liquidation levels">
        <p>
          At 1x a long can never be liquidated: its equity always equals its value. A short loses as the mark rises, and the
          collateral it put up is its whole buffer.
        </p>
        <Figure caption={`Ana, Ben and Cem from the Trading page. Cem can be liquidated above ${mark(CEM.liquidation!)}, and Cem's collateral is used up at ${mark(CEM.bankrupt!)}. Ben, with more collateral, is safe up to ${mark(BEN.liquidation!)}.`}>
          <LevelsChart />
        </Figure>
        <p>For a short opened at the entry price, liquidation starts where</p>
        <Formula>equity − size × (mark − entry) &lt; 20% × size × mark</Formula>
        <p>
          A short that holds only its initial margin can be liquidated above <N>1.667×</N> its entry price, and its collateral is
          used up at <N>2×</N>.
        </p>
      </Section>

      <Section id="adl" title="Auto-deleveraging (ADL)">
        <p>
          Long and short open interest are always equal. When a position is closed at the mark without a counterparty, the
          opposite side loses the same number of units, split pro rata over all its positions. Those positions keep the profit
          they earned up to that mark.
        </p>
        <Figure caption={`During the transfer fixing in the example, Cem's short is closed at ${mark(FIXING.at)}. Ana holds the whole long side, so Ana's long falls from 300 to 200 units.`}>
          <AdlDiagram />
        </Figure>
        <p>
          ADL is why a winner can receive less than the full move: after the reduction, only the remaining units gain. In the
          example Ana earns <N>{usd(FIXING.anaProfit)}</N> instead of <N>{usd(FIXING.anaFull)}</N>.{" "}
          <D to="/docs/transfer-fees#walk">The full fixing</D>
        </p>
      </Section>

      <Section id="where-profit-comes-from" title="Where profit comes from">
        <p>
          There is no insurance fund and no outside liquidity. A winner's profit comes only from the losers' collateral. After
          every mark change the keeper settles in this order: losses first, then liquidations, then gains. This way a loser who
          cannot pay is caught before any profit leaves the pool.
        </p>
        <p>A profit can be smaller than the move in three cases:</p>
        <ul>
          <li>The move is larger than the losers' collateral, so liquidation and ADL cut the winning positions.</li>
          <li>
            A loser withdrew collateral above the initial margin before the mark moved. The program cannot stop this, so winners
            can rely only on the losers' initial margin.
          </li>
          <li>A liquidation comes too late, and the market enters deficit mode (below).</li>
        </ul>
      </Section>

      <Section id="deficit" title="Deficit mode and reset">
        <p>
          If a loss outgrows the loser's collateral before liquidation, the market cannot pay all winners. It enters deficit
          mode: new positions are refused, and winners are paid pro rata once every position is closed.
        </p>
        <p>
          A test on a local validator shows the effect. Ana is long <N>60</N> and Cem long <N>40</N>. Ben is short <N>100</N>{" "}
          with <N>{usd(DEFICIT.benEquity)}</N> of equity. The keeper is switched off, and the mark jumps from <N>5.00</N> to{" "}
          <N>11.00</N>. Ben's loss is <N>{usd(DEFICIT.loss)}</N>, so <N>{usd(DEFICIT.uncovered)}</N> is uncovered:
        </p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Trader</th>
                <th scope="col" className={s.right}>Full profit</th>
                <th scope="col" className={s.right}>Paid, before own trade fee</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Ana, long 60</td>
                <td className={s.right}>{usd(DEFICIT.anaFull)}</td>
                <td className={s.right}>{usd(DEFICIT.anaPaid)}</td>
              </tr>
              <tr>
                <td>Cem, long 40</td>
                <td className={s.right}>{usd(DEFICIT.cemFull)}</td>
                <td className={s.right}>{usd(DEFICIT.cemPaid)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Then the operator's service resets the market. It starts a wind-down, waits the exit window of <N>750</N> slots (about
          five minutes), closes the remaining positions at the mark, pays the winners and reopens the market closed. Trading
          resumes only after a new <D to="/docs/trading#opening-auction">opening auction</D>.
        </p>
        <Note kind="risk" title="A market can be ended for good">
          <p>
            After the exit window, anyone can close the remaining positions and resolve the market, which ends it permanently.
            Winners then claim their payout with a separate instruction that neither the app nor the operator's service sends
            today. The reset is tested on a local validator only.
          </p>
        </Note>
      </Section>

      <Section id="what-is-enforced" title="What the programs enforce">
        <p>
          Margin, fees, the trade band, the open-interest cap and the liquidation rules are enforced on chain for every trade.
          When liquidations happen, and in which order, depends on whoever sends them: today that is the operator's keeper.
          Disabled buttons in the app are a convenience, not a protection.
        </p>
      </Section>
    </DocPage>
  );
}
