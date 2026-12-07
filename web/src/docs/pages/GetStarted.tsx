import { Link } from "react-router";
import { useDeployment } from "../live";
import { D, DocPage, N, Note, Section } from "../parts";

export function GetStarted() {
  const d = useDeployment();
  return (
    <DocPage title="Get started" lead="Trade on devnet in a few minutes. Everything uses test funds.">
      <Section id="before" title="What you need">
        <p>
          Nothing to install. Choose <strong>Continue with a test account</strong> when you sign in: the account is a key
          kept in this browser. If you prefer, use your own Solana wallet set to devnet, such as Phantom.
        </p>
      </Section>

      <Section id="steps" title="Steps">
        <ol>
          <li>
            Open a <Link to="/">market</Link> and select <strong>Sign in</strong>.
          </li>
          <li>
            Select <strong>Get test funds</strong>. You receive <N>{d.faucetUsdc.toLocaleString("en-US")}</N> test USDC. An account with
            less than <N>0.01</N> SOL also receives <N>{d.faucetSol}</N> SOL for transaction fees, once.
          </li>
          <li>
            Select <strong>Create trading account</strong>. One transaction creates your portfolio and your order book at addresses
            derived from your key. With the same key, the app finds them again on any device.
          </li>
          <li>
            Select <strong>Deposit test USDC</strong>. The deposit becomes your collateral.
          </li>
          <li>
            Choose Long or Short and place an order. <strong>Market</strong> takes resting orders now. <strong>Limit</strong> rests in
            your book until someone takes it. Before you sign, the ticket shows the fill price, the fees and the margin.
          </li>
          <li>
            To exit, select <strong>Close position</strong> in the Positions tab, then <strong>Withdraw test USDC</strong>.
          </li>
        </ol>
        <p>Before your first trade the app shows the risks once. You sign every transaction yourself.</p>
      </Section>

      <Section id="before-the-opening" title="Before the market opens">
        <p>
          A new market starts in its opening auction. You can place limit orders, but nothing fills until the operator opens the
          market at one price. <D to="/docs/trading#opening-auction">Opening auction</D>
        </p>
      </Section>

      <Section id="problems" title="If something does not work">
        <ul>
          <li>
            <strong>"No resting order within the trade band can fill this now."</strong> Nobody offers the other side within{" "}
            <N>±3%</N> of the mark. Place a limit order instead.
          </li>
          <li>
            <strong>"All 8 order slots are in use."</strong> Each book holds eight orders. Cancel one in the Orders tab.
          </li>
          <li>
            <strong>A trade fails although the book shows an order.</strong> Orders do not reserve collateral, so the other trader
            may no longer have enough. The app simulates every trade first and tells you why it would fail.
          </li>
        </ul>
        <Note kind="testnet" title="Two tabs, one wallet">
          <p>Two browser tabs of one wallet can overwrite each other's limit order. Use one tab for orders.</p>
        </Note>
      </Section>
    </DocPage>
  );
}
