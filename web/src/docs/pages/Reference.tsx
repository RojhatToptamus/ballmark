import { SAVED_AT, SEPOLIA, etherscan, explorer, useDeployment, wormholescan } from "../live";
import { DocPage, Ext, Section } from "../parts";
import s from "../docs.module.css";

/** The devnet end-to-end test of 5 December 2026: its own market and contract, not the live market. */
const TEST_RUN = {
  market: "GgG9ShVdDp5BXcUy5iywAqD5SYJyqxL3TMJTeZkYdKK9",
  contract: "0x2ad30E8Aee5891584467EbC3dA543b8b1D9560bB",
  txs: [
    ["Opening auction: price set and market opened", "sol", "zP96P6j9ZRgcNyB7ZUAfDch4x2KX6QQnAuZK4YTfabfF1mRUitBKg4bLqMkj7HFRLk1jefz2ydK4f9ASYpRz1gm"],
    ["Fee asserted on UMA (challenge period 120 s)", "eth", "0xa9f979c2b5a2c61c31dc29b526614c2aed87298bcd17f867a9cca611625723e1"],
    ["Signed Wormhole message", "vaa", ""],
    ["Fee delivered to FixingFeed", "sol", "59hT1B5uxHqZn5xyob72vQsU8uxvMaP6QfihgFhEod2aBLPVcrhYGNPdZeomEExmL8jeG5Tw8wkUr43NKrKgLtDz"],
    ["Liquidation during the walk, with ADL", "sol", "Dq4MMAGykJXfEjR4W2aBuktQ5RQMzwgsuHuATAAG8F3amoxyXftfijR5h1XQfGqC6aPK7TSBLfp9x7NnuMvCJ3d"],
    ["Walk ended at the fee", "sol", "5or5RLdFyz7GCnTgG3R8Sq2LtmT3nCUqZaXMs3zc55usUSn3YhNJNfV6YyQFobC1dhJKYtfJGN56pE1vffXW1wG2"],
  ] as const,
};

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;

function Addr({ href, value }: { href: string; value: string }) {
  return (
    <Ext href={href}>
      <span className={s.mono}>{short(value)}</span>
    </Ext>
  );
}

const GLOSSARY: [string, string][] = [
  ["Mark", "The market's price, in millions of US dollars of transfer fee. Every position is valued at it."],
  ["Unit", "One unit of a position is worth the mark in test USDC."],
  ["Trade band", "Fills must be within ±3% of the mark."],
  ["Premium", "An average of how far new positions traded from the mark. The oracle turns it into mark moves."],
  ["Collateral", "Test USDC in your trading account."],
  ["Initial margin", "Collateral locked by a position: 100% of its value at 1x."],
  ["Maintenance margin", "20% of the position's value at the mark. Below it, the position can be liquidated."],
  ["Withdrawable", "Collateral above the initial margin."],
  ["Pending profit", "Profit credited to a position that moves into equity once the losing side has settled."],
  ["Open interest", "The total size of open long positions, which always equals the short side."],
  ["Auto-deleveraging (ADL)", "When a position closes without a counterparty, the other side shrinks pro rata."],
  ["Deficit mode", "A loss larger than the loser's collateral: winners are paid pro rata after every position closes."],
  ["Keeper", "Sends settlements and liquidations after mark changes. The operator runs one; anyone can."],
  ["Crank", "The oracle update. Anyone can send it."],
  ["Portfolio, order book", "Your trading account: collateral and positions, and your eight order slots."],
  ["Assertion", "A claim on UMA that a fee is correct, backed by a bond."],
  ["Challenge period", "The time in which anyone can dispute an assertion. UMA calls it liveness."],
  ["Fixing", "The re-pricing of the mark to a confirmed transfer fee: the walk."],
  ["Guardian", "Ballmark's operator service. Not to be confused with Wormhole's Guardians, who sign messages."],
];

export function Reference() {
  const d = useDeployment();
  const p = d.params;
  const live = d.source === "live";
  return (
    <DocPage title="Reference" lead="Addresses, parameters, example transactions and terms.">
      <Section id="addresses" title="Live deployment">
        <p className={s.live}>
          {live ? "Read from the service now (GET /api/config)." : `Saved values from ${SAVED_AT}. The service did not answer, so these may be out of date.`}
        </p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <tbody>
              <tr><td>Percolator core</td><td><Addr href={explorer.address(d.core)} value={d.core} /></td></tr>
              <tr><td>LimitMatcher</td><td><Addr href={explorer.address(d.limitMatcher)} value={d.limitMatcher} /></td></tr>
              <tr><td>EwmaOracle</td><td><Addr href={explorer.address(d.ewmaOracle)} value={d.ewmaOracle} /></td></tr>
              <tr><td>FixingFeed</td><td><Addr href={explorer.address(d.fixingFeed)} value={d.fixingFeed} /></td></tr>
              <tr><td>Market</td><td><Addr href={explorer.address(d.market)} value={d.market} /></td></tr>
              <tr><td>Price feed</td><td><Addr href={explorer.address(d.feed)} value={d.feed} /></td></tr>
              <tr><td>Test USDC mint</td><td><Addr href={explorer.address(d.mint)} value={d.mint} /></td></tr>
              <tr><td>Collateral vault</td><td><Addr href={explorer.address(d.vault)} value={d.vault} /></td></tr>
              <tr><td>TransferFeeOracle (Sepolia)</td><td><Addr href={etherscan.address(d.transferFeeOracle)} value={d.transferFeeOracle} /></td></tr>
              <tr><td>UMA Optimistic Oracle V3 (Sepolia)</td><td><Addr href={etherscan.address(SEPOLIA.uma)} value={SEPOLIA.uma} /></td></tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="parameters" title="Parameters">
        <div className={s.tableWrap}>
          <table className={s.table}>
            <tbody>
              <tr><td>Initial margin</td><td>{p.imBps / 100}% (1x)</td></tr>
              <tr><td>Maintenance margin</td><td>{p.mmBps / 100}%</td></tr>
              <tr><td>Trade fee</td><td>{p.tradeFeeBps / 100}%, both sides on opening, the receiver on a hand-off, none on a mutual close</td></tr>
              <tr><td>Liquidation fee</td><td>{p.liqFeeBps / 100}% of the position's value</td></tr>
              <tr><td>Price-impact fee</td><td>{p.impactFeeBps / 100}% of the value a trade's premium will move</td></tr>
              <tr><td>Trade band and largest mark step</td><td>±{p.maxMoveBps / 100}%</td></tr>
              <tr><td>Premium horizon</td><td>{p.premiumDecaySlots.toLocaleString("en-US")} slots, about 32 minutes</td></tr>
              <tr><td>Oracle staleness limit</td><td>{p.maxStalenessSlots.toLocaleString("en-US")} slots, about an hour</td></tr>
              <tr><td>Exit window of a wind-down</td><td>{p.exitWindowSlots} slots, about five minutes</td></tr>
              <tr><td>Open-interest cap</td><td>{d.oiCapUsdc.toLocaleString("en-US")} test USDC of value</td></tr>
              <tr><td>Challenge period, bond</td><td>{SEPOLIA.challengeSeconds} seconds, {SEPOLIA.bondTokens.toLocaleString("en-US")} test tokens (read from the contract on {SAVED_AT})</td></tr>
              <tr><td>Faucet</td><td>{d.faucetUsdc.toLocaleString("en-US")} test USDC per grant, {d.faucetSol} SOL once</td></tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="examples" title="Example transactions">
        <p>
          From the devnet test of 5 December 2026. It used its own market (<Addr href={explorer.address(TEST_RUN.market)} value={TEST_RUN.market} />) and
          contract (<Addr href={etherscan.address(TEST_RUN.contract)} value={TEST_RUN.contract} />), not the live market.
        </p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <tbody>
              {TEST_RUN.txs.map(([label, kind, id]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>
                    {kind === "sol" && <Addr href={explorer.tx(id)} value={id} />}
                    {kind === "eth" && <Addr href={etherscan.tx(id)} value={id} />}
                    {kind === "vaa" && <Ext href={wormholescan.vaa(10002, TEST_RUN.contract, 0)}>Wormholescan</Ext>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="glossary" title="Terms">
        <div className={s.tableWrap}>
          <table className={s.table}>
            <tbody>
              {GLOSSARY.map(([t, def]) => (
                <tr key={t} id={`term-${t.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                  <td>{t}</td>
                  <td>{def}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="links" title="Upstream projects">
        <ul>
          <li><Ext href="https://github.com/aeyakovenko/percolator-lean">percolator-lean</Ext>: the core, the LimitMatcher and EwmaOracle</li>
          <li><Ext href="https://github.com/aeyakovenko/lean-svm">lean-svm</Ext>: the compiler from Lean to Solana programs</li>
          <li><Ext href="https://docs.uma.xyz/developers/optimistic-oracle-v3">UMA Optimistic Oracle V3</Ext></li>
          <li><Ext href="https://wormhole.com/docs/protocol/infrastructure/vaas/">Wormhole messages (VAAs)</Ext></li>
        </ul>
      </Section>
    </DocPage>
  );
}
