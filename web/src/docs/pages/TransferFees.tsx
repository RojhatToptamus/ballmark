import { Lifecycle } from "../diagrams/Lifecycle";
import { WalkChart } from "../diagrams/WalkChart";
import { SEPOLIA } from "../live";
import { FIXING, WALK } from "../scenario";
import { D, DocPage, Figure, N, Note, Section, Ext, mark, usd } from "../parts";

export function TransferFees() {
  return (
    <DocPage
      title="Transfer fees"
      lead="The only outside price Ballmark accepts is a transfer fee that a club discloses officially. Once the fee is confirmed, the mark walks to it."
    >
      <Section id="which-fees-count" title="Which fees count">
        <p>
          A guaranteed, fixed fee for a completed permanent transfer, stated in an official disclosure, such as a listed club's
          filing with its stock exchange. Conditional add-ons, sell-on shares, agent fees and payments to the player are not
          part of it. A fee in another currency is converted into US dollars with the ECB reference rates of the disclosure date, or of the
          latest earlier date with published rates.
        </p>
        <p>
          Loans, free transfers and press reports do not count. Without a qualifying fee nothing happens, and the market keeps
          trading. The binding wording is the claim text in Ballmark's contract on Sepolia, which every assertion uses.
        </p>
        <p>
          A fee converts directly into a mark: <N>$10,000,000</N> is a mark of <N>10.00</N>.
        </p>
      </Section>

      <Section id="lifecycle" title="From disclosure to mark">
        <Figure wide caption="Steps 1 to 5 change nothing on Solana, and the market trades as usual. Anyone can perform the steps marked Anyone, so the fee still arrives if the operator's service stops.">
          <Lifecycle />
        </Figure>
        <p>
          Solana accepts a fee only in a message signed by Wormhole's Guardians, sent by Ballmark's contract, for this market. The
          contract sends it only after UMA settled the assertion as true. An asserted fee that is not settled as true cannot move
          the mark.
        </p>
      </Section>

      <Section id="disputes" title="Disputes">
        <p>
          During the challenge period anyone can dispute an assertion by posting the same bond on UMA. UMA's token holders then
          vote, which takes about two to three days on Ethereum mainnet. If they confirm the fee, it continues to Solana. If they
          reject it, the asserter loses the bond and the disputer receives half of it. The market trades as usual meanwhile.
        </p>
        <Note kind="testnet" title="On the test deployment">
          <p>
            The challenge period is {SEPOLIA.challengeSeconds} seconds, so that a test fee arrives within minutes. UMA's default is two hours. The bond is{" "}
            {SEPOLIA.bondTokens.toLocaleString("en-US")} test tokens. Disputes are tested on a local copy of Sepolia, where a test contract
            decides the vote. On Wormhole's test network a single Guardian signs messages, where the main network needs 13 of 19.
          </p>
        </Note>
      </Section>

      <Section id="walk" title="The walk">
        <p>
          When the fee reaches Solana, the operator's service turns new positions off and sends oracle updates. Each update
          moves the mark at most 3% toward the fee. After each step the keeper settles positions and liquidates those below their
          maintenance margin. From <N>5.00</N> to <N>10.00</N> this takes {WALK.length - 1} updates.
        </p>
        <Figure caption={`A fee of $10 million arrives while the mark is 5.00. Bob (short 200) loses ${usd(FIXING.bobLoss)} and stays open. Charlie (short 100) passes the liquidation level at update ${FIXING.step}.`}>
          <WalkChart />
        </Figure>
        <ol>
          <li>
            At <N>{mark(FIXING.at)}</N>, Charlie's equity of <N>{usd(FIXING.charlieEquityAt)}</N> is below the maintenance margin of{" "}
            <N>{usd(FIXING.charlieMmAt)}</N>. The keeper closes Charlie's short at the mark. Charlie pays <N>{usd(FIXING.liqFee)}</N> and keeps{" "}
            <N>{usd(FIXING.charlieLeft)}</N>.
          </li>
          <li>
            Nobody takes Charlie's short over, so <D to="/docs/liquidation#adl">ADL</D> cuts Alice's long from <N>300</N> to{" "}
            <N>200</N> units. Alice keeps the <N>{usd(FIXING.aliceFirst)}</N> earned so far.
          </li>
          <li>
            The remaining 200 units gain <N>{usd(FIXING.aliceSecond)}</N> up to the fee. Alice's profit is{" "}
            <N>{usd(FIXING.aliceProfit)}</N>, not <N>{usd(FIXING.aliceFull)}</N>, which is exactly what Bob and Charlie lost.
          </li>
        </ol>
        <p>
          When the mark reaches the fee, the cap returns and the market trades at the new price. About a minute later, trades move
          the mark again. Premium left from earlier trades is not cleared and can move the mark a little after the walk.
        </p>
        <p>
          A devnet test on 5 December 2026 ran the same sequence with real transactions: {WALK.length - 1} updates from 5.00 to 10.00,
          a liquidation at 8.517309 and the long side cut to 230 of 330 units. <D to="/docs/reference#examples">Transactions</D>
        </p>
      </Section>

      <Section id="during-a-fixing" title="During a fixing">
        <p>
          While the fee is on UMA, the market is fully open. During the walk, new positions are off, but the program cannot block
          the rest: you can still close against a counterparty, hand your position to another trader, or withdraw collateral
          above your initial margin.
        </p>
        <p>
          Several fees can be asserted at once. Solana applies confirmed fees in the order of their assertion times and refuses
          an older one that arrives late. A newer fee that arrives during a walk becomes the new target.
        </p>
        <p>
          If the operator's service stops, anyone can settle, publish, deliver and send the updates. The mark then walks with the
          market open to new positions, and liquidations happen only if someone sends them.
        </p>
      </Section>

      <Section id="risks" title="Risks">
        <Note kind="risk" title="The fee is public before the mark moves">
          <p>
            An asserted fee is visible for the whole challenge period. Traders who expect it can take resting orders near the old
            mark first. Do not leave orders resting while a fee is pending.
          </p>
        </Note>
        <Note kind="risk" title="A wrong fee is not reversed">
          <p>
            A false fee that nobody disputes in time moves the mark as if it were true. Only a later true assertion corrects it,
            and liquidated positions do not come back.
          </p>
        </Note>
        <p>
          <Ext href="https://docs.uma.xyz/developers/optimistic-oracle-v3">UMA Optimistic Oracle V3</Ext> and{" "}
          <Ext href="https://wormhole.com/docs/protocol/infrastructure/vaas/">Wormhole messages</Ext> are documented by their
          projects. <D to="/docs/protocol#components">How Ballmark uses them</D>
        </p>
      </Section>
    </DocPage>
  );
}
