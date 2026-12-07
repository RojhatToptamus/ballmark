import { Architecture } from "../diagrams/Architecture";
import { D, DocPage, Ext, Figure, Section } from "../parts";
import s from "../docs.module.css";

export function Protocol() {
  return (
    <DocPage title="Protocol and trust" lead="What runs where, what the programs guarantee, what the operator controls, and what is not solved.">
      <Section id="architecture" title="Architecture">
        <Figure wide caption="Trades, collateral and the mark live on Solana. Transfer fees are confirmed on Ethereum Sepolia and carried to Solana by Wormhole. The operator's guardian service sends routine transactions; it holds the admin key but no key that sets the mark.">
          <Architecture />
        </Figure>
      </Section>

      <Section id="components" title="Components">
        <p>
          <strong>Percolator core.</strong> Ballmark's trading engine is{" "}
          <Ext href="https://github.com/aeyakovenko/percolator-lean">Percolator</Ext>, an open-source perpetuals engine written in
          Lean and compiled to a Solana program. It holds the collateral and does the accounting: trades, margin, profit and
          loss, liquidation, auto-deleveraging, deficit mode and wind-down. Ballmark uses it because it already handles a market
          whose losers cannot pay, without an insurance fund, and because its source comes with machine-checked proofs.
        </p>
        <p>
          <strong>LimitMatcher.</strong> Percolator's order-book program. Every trader has a book, and a taker fills makers'
          orders through the core in one transaction.
        </p>
        <p>
          <strong>EwmaOracle.</strong> Percolator's oracle program. Its address is the market's oracle authority, so no key signs a
          price update, although the admin key can replace the oracle authority. It moves the mark along the trade
          premium, or toward a confirmed fee.{" "}
          <D to="/docs/trading#how-the-mark-moves">How the mark moves</D>
        </p>
        <p>
          <strong>FixingFeed.</strong> Ballmark's own Solana program. It holds the fee that EwmaOracle moves the mark toward, and it
          accepts a fee only from a Wormhole message sent by Ballmark's contract for this market.
        </p>
        <p>
          <strong>TransferFeeOracle.</strong> Ballmark's contract on Sepolia. It asserts a fee on UMA's Optimistic Oracle V3 with a
          fixed claim text and bond, and after UMA settles the assertion as true it publishes the fee through Wormhole. It has no
          owner and no settings that can change.
        </p>
        <p>
          <strong>Guardian.</strong> The operator's service. It sends oracle updates, runs the keeper, relays fees from UMA to
          Solana, runs the opening auction and the deficit reset, records the market's history and serves the app's data.
        </p>
        <p>
          <strong>Market maker.</strong> A script that places ordinary limit orders around the mark with test funds. It has no
          special rights and stops quoting while a fee is pending.
        </p>
      </Section>

      <Section id="changes" title="What Ballmark changed in Percolator">
        <p>The core and the order-book program run with a small set of changes. Every changed place is marked in the source.</p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Change</th>
                <th scope="col">Effect</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Slower wind-down by strangers</td>
                <td>Without the admin, a market can be wound down only after about 30 days without an oracle update</td>
                <td>An oracle outage pauses the market instead of letting anyone close every position</td>
              </tr>
              <tr>
                <td>Reopen</td>
                <td>An empty, fully paid market that was wound down can become active again</td>
                <td>One market per player: a deficit reset does not end it</td>
              </tr>
              <tr>
                <td>Adjustable open-interest cap</td>
                <td>The admin can change the cap at any time; nothing else can change after creation</td>
                <td>The closed state before the opening and during a fixing, and a cap that follows the mark</td>
              </tr>
              <tr>
                <td>Price-impact fee</td>
                <td>A trade that grows the premium pays the value the resulting mark move will transfer</td>
                <td>Moving the mark with your own trades costs about as much as it can earn</td>
              </tr>
              <tr>
                <td>Stricter admin roles</td>
                <td>Only one role can replace the oracle authority; unknown roles fail</td>
                <td>Removed functions cannot be reached by accident</td>
              </tr>
              <tr>
                <td>Ownership check on fills</td>
                <td>A fill settles only against the portfolio of the book's owner</td>
                <td>Orders are filled for the trader who placed them</td>
              </tr>
              <tr>
                <td>Oracle accepts the impact fee</td>
                <td>EwmaOracle accepts a market whose protection against self-trading is the impact fee</td>
                <td>The mark can follow trades at the product's speed. It is safe only with the changed core</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          The upstream proofs still build, but two needed repairs and one now guarantees less: a stranger must wait the extra
          30 days. No proof covers the added code. The programs are not formally verified and not audited.
        </p>
      </Section>

      <Section id="guarantees" title="Guaranteed by the programs, done by the operator">
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">The programs enforce</th>
                <th scope="col">The operator's service does (anyone can)</th>
                <th scope="col">Only the admin key can</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Custody of collateral, margin, fees, the trade band</td>
                <td>Oracle updates</td>
                <td>Change the open-interest cap, close the market to new positions</td>
              </tr>
              <tr>
                <td>How the mark moves, at most 3% per update</td>
                <td>Keeper: settling and liquidating</td>
                <td>Set the opening price of an empty, closed market</td>
              </tr>
              <tr>
                <td>Liquidation and ADL rules</td>
                <td>Relaying a confirmed fee from UMA to Solana</td>
                <td>Start a wind-down, reopen a reset market</td>
              </tr>
              <tr>
                <td>Only a confirmed fee reaches the feed</td>
                <td>Asserting proposed fees on UMA</td>
                <td>Replace the oracle authority, upgrade all four programs, mint test USDC</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="trust" title="Who you trust">
        <ul>
          <li>
            <strong>The operator.</strong> The admin key can replace the oracle authority and upgrade the programs, so it can change
            anything. It cannot sign a mark directly.
          </li>
          <li>
            <strong>Disputers.</strong> A false fee that nobody disputes within the challenge period moves the mark.
          </li>
          <li>
            <strong>UMA's voters</strong> decide a dispute either way.
          </li>
          <li>
            <strong>Wormhole's Guardians</strong> could sign a message that the contract never sent. On the test network one key signs.
          </li>
        </ul>
      </Section>

      <Section id="limits" title="Known limits">
        <ul>
          <li>The mark can get stuck when opinions move more than 3% from it, and it moves at most 3% per 32 minutes.</li>
          <li>Wash trading is made expensive by the impact fee, not prevented.</li>
          <li>Whoever reads a disclosure first can trade against resting orders at the old mark.</li>
          <li>The losing side can withdraw collateral above its initial margin before a fixing.</li>
          <li>Most transfers never disclose a fee, so many players have no outside anchor at all.</li>
          <li>Nobody runs takeover liquidations, and one service relays fees.</li>
          <li>Each market has its own Dex on the same programs and test-USDC mint: collateral in one market does not back a position in another.</li>
        </ul>
        <p>
          The same limits appear, with their mechanism, on <D to="/docs/trading#how-the-mark-moves">Trading</D>,{" "}
          <D to="/docs/liquidation#where-profit-comes-from">Liquidation and losses</D> and{" "}
          <D to="/docs/transfer-fees#risks">Transfer fees</D>.
        </p>
      </Section>
    </DocPage>
  );
}
