import { BAND, DAN, OI_CAP_UNITS, TRADERS } from "../scenario";
import { D, DocPage, Formula, N, Note, Section, mark, qty, usd } from "../parts";
import s from "../docs.module.css";

export function Trading() {
  return (
    <DocPage
      title="Trading"
      lead="How prices, orders, collateral and costs work. One example runs through these pages: Alice, Bob and Charlie open positions when the market opens at 5.00."
    >
      <Section id="prices" title="Four prices">
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Price</th>
                <th scope="col">What it is</th>
                <th scope="col">What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Order price</td>
                <td>The limit you set on an order</td>
                <td>Decides which orders can fill</td>
              </tr>
              <tr>
                <td>Execution price</td>
                <td>The price of a fill, within ±3% of the mark</td>
                <td>The difference to the mark is paid in cash between the two traders</td>
              </tr>
              <tr>
                <td>Mark</td>
                <td>The market's price, moved only by the oracle</td>
                <td>Values every position: margin, profit and loss, liquidation</td>
              </tr>
              <tr>
                <td>Transfer fee</td>
                <td>An official fee, confirmed on UMA</td>
                <td>The mark walks to it</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="orders" title="Orders">
        <p>
          Every trader has a personal order book with eight slots. A <strong>market order</strong> takes resting orders from other
          books, one signature for the whole fill. A <strong>limit order</strong> rests in your book until someone takes it. Resting
          orders never fill each other: a crossing order waits for a taker.
        </p>
        <p>
          Fills must be within the <strong>trade band</strong>, ±3% of the mark. At a mark of <N>5.00</N> that is{" "}
          <N>{mark(BAND.low)}</N> to <N>{mark(BAND.high)}</N>. Orders outside the band rest until the mark comes closer. Orders do
          not reserve collateral, so a fill fails if either side lacks margin when it happens.
        </p>
      </Section>

      <Section id="opening-auction" title="Opening auction">
        <p>
          A new market accepts orders but no trades. When the operator opens it, the service picks the one price at which the
          most units can trade between different wallets, sets the mark there and raises the open-interest cap.
        </p>
        <p>
          In the example, Alice bids for <N>300</N> units at <N>5.00</N>, Bob offers <N>200</N> at <N>4.90</N> and Charlie offers{" "}
          <N>100</N> at <N>5.00</N>. All <N>300</N> units can trade at <N>5.00</N>, so the market opens there.
        </p>
        <p>
          The auction sets the price. It does not fill orders. Orders placed before the opening fill at the opening price when
          someone takes them, here Alice with one market order. Each side pays the <N>0.2%</N> trade fee.
        </p>
      </Section>

      <Section id="collateral" title="Collateral, margin and profit">
        <p>
          Your collateral is the test USDC in your trading account. Opening a position locks its full value as{" "}
          <strong>initial margin</strong>. The <strong>maintenance margin</strong> is <N>20%</N> of the value at the mark. Below it,
          the position can be <D to="/docs/liquidation">liquidated</D>. You can withdraw what is above the initial margin.
        </p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Trader</th>
                <th scope="col">Position at 5.00</th>
                <th scope="col" className={s.right}>Deposit</th>
                <th scope="col" className={s.right}>Trade fee</th>
                <th scope="col" className={s.right}>Initial margin</th>
                <th scope="col" className={s.right}>Withdrawable</th>
              </tr>
            </thead>
            <tbody>
              {TRADERS.map((t) => (
                <tr key={t.name}>
                  <td>{t.name}</td>
                  <td>{t.side === "long" ? "Long" : "Short"} {qty(t.qty)}</td>
                  <td className={s.right}>{usd(t.deposit)}</td>
                  <td className={s.right}>{usd(t.fee)}</td>
                  <td className={s.right}>{usd(t.initialMargin)}</td>
                  <td className={s.right}>{usd(t.withdrawable)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Profit and loss is size × the change of the mark. If the mark moves from <N>5.00</N> to <N>6.00</N>, Alice gains{" "}
          <N>300</N>, Bob loses <N>200</N> and Charlie loses <N>100</N>. Your realized profit can be withdrawn while the position stays
          open.
        </p>
        <p>
          Profit is paid only from the losing side's collateral. Until the losers' accounts are settled, a gain shows as{" "}
          <strong>pending profit</strong>. The operator's keeper settles all positions after each mark change, and anyone can do
          the same. <D to="/docs/liquidation#where-profit-comes-from">Where profit comes from</D>
        </p>
      </Section>

      <Section id="costs" title="What a fill costs">
        <p>
          Alice, Bob and Charlie traded at the mark and paid only the trade fee. A fill away from the mark costs more. Say Dan buys{" "}
          <N>40</N> units at <N>{mark(DAN.exec)}</N>, the top of the band, while <N>300</N> units are open:
        </p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col">Cost</th>
                <th scope="col">Rule</th>
                <th scope="col" className={s.right}>Dan pays</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Trade fee</td>
                <td>0.2% of size × mark, paid by both sides when a position opens</td>
                <td className={s.right}>{usd(DAN.fee)}</td>
              </tr>
              <tr>
                <td>Spread</td>
                <td>Size × distance from the mark, paid to the other trader</td>
                <td className={s.right}>{usd(DAN.spread)}</td>
              </tr>
              <tr>
                <td>Impact fee</td>
                <td>The value that Dan's trade will move between longs and shorts (below)</td>
                <td className={s.right}>{usd(DAN.impact, 4)}</td>
              </tr>
              <tr>
                <td>Total</td>
                <td />
                <td className={s.right}>{usd(DAN.total, 4)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Closing a position against a trader who also closes pays no trade fee. A devnet test on 5 December 2026 measured these
          exact amounts on chain.
        </p>
      </Section>

      <Section id="how-the-mark-moves" title="How the mark moves">
        <p>
          The market keeps the <strong>premium</strong>: an average of how far new positions traded from the mark, at most ±3%.
          Each trade pulls it by a weight of size ÷ open interest, at most 25%. Dan's trade at +3% with a weight of{" "}
          <N>40 ÷ 340</N> sets it to <N>{(Number(DAN.premium) / 1e4).toFixed(4)}%</N>.
        </p>
        <p>
          An oracle program, EwmaOracle, then turns the premium into mark moves. Anyone can trigger it, and the operator's service
          does so about once a minute (150 slots) while there is a premium:
        </p>
        <Formula>
          move = mark × premium × slots since the last update (at most 4,800) ÷ 4,800
        </Formula>
        <p>
          An update <N>{DAN.slots.toString()}</N> slots after Dan's trade moves the mark from <N>5.000000</N> to <N>{mark(DAN.markAfter, 6)}</N>, and the
          same share of the premium is used up. The impact fee charged Dan for the whole move in advance:{" "}
          <N>{qty(DAN.oiAfter)}</N> units × <N>5.00</N> × <N>{(Number(DAN.premium) / 1e4).toFixed(4)}%</N> ={" "}
          <N>{usd(DAN.impact, 4)}</N>. Moving the mark with your own trades therefore costs about as much as it can earn.
        </p>
        <p>
          The mark moves at most 3% per update, and a full 3% needs the premium at its limit for 4,800 slots, about 32 minutes.
          Resting orders do not move the mark. Without any update for 9,000 slots, about an hour, new positions and liquidations
          stop until the next update.
        </p>
        <Note kind="risk" title="The mark can get stuck">
          <p>
            Trades must stay within ±3% of the mark. If opinions move further away, nobody may trade, so the mark cannot follow.
            You may be unable to close your position until the next official transfer, or at all.
          </p>
        </Note>
      </Section>

      <Section id="open-interest-cap" title="Open-interest cap">
        <p>
          The market accepts open positions up to <N>25,000</N> test USDC of value: <N>{qty(OI_CAP_UNITS)}</N> units at a mark of{" "}
          <N>5.00</N>. The operator's service adjusts the cap as the mark moves. It sets the cap to its minimum, 0.000001 units, to turn new
          positions off before the opening and during a transfer fixing. Closing, handing a position to another trader and
          withdrawing free collateral stay possible.
        </p>
      </Section>
    </DocPage>
  );
}
