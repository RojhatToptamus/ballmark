// The risk disclosure, one click away from every trading surface. It lists the known issues of the prototype
// as open problems; none of them is described as solved.
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { integer, percentBps } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { TextButton } from "../ui/TextButton";
import s from "./RiskDisclosure.module.css";

interface Disclosure {
  show: () => void;
  /** Before a wallet's first trade: resolves true once the user has acknowledged the risks (remembered per wallet). */
  acknowledge: (wallet: string) => Promise<boolean>;
}

const DisclosureContext = createContext<Disclosure | null>(null);
const ackKey = (wallet: string) => `ballmark.riskAcknowledged.${wallet}`;

function acknowledged(wallet: string): boolean {
  try {
    return localStorage.getItem(ackKey(wallet)) === "1";
  } catch {
    return false;
  }
}

export function DisclosureProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<{ wallet: string; resolve: (ok: boolean) => void } | null>(null);
  const show = useCallback(() => setOpen(true), []);
  const acknowledge = useCallback(
    (wallet: string) => (acknowledged(wallet) ? Promise.resolve(true) : new Promise<boolean>((resolve) => setPending({ wallet, resolve }))),
    [],
  );
  const finish = (ok: boolean) => {
    if (!pending) return;
    if (ok) {
      try {
        localStorage.setItem(ackKey(pending.wallet), "1");
      } catch {
        // Without storage the question comes back next time.
      }
    }
    pending.resolve(ok);
    setPending(null);
  };
  const value = useMemo(() => ({ show, acknowledge }), [show, acknowledge]);
  return (
    <DisclosureContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen} title="Risks of this market" description="Ballmark is a prototype on a Solana test network with test USDC. Read this before you trade." width="wide">
        <RiskText />
      </Dialog>
      <Dialog
        open={pending !== null}
        onOpenChange={(o) => !o && finish(false)}
        title="Before your first trade"
        description="Ballmark is a prototype on a Solana test network with test USDC. Read the risks once before you trade."
        width="wide"
      >
        <RiskText />
        <div className={s.actions}>
          <Button variant="secondary" onClick={() => finish(false)}>
            Not now
          </Button>
          <Button variant="primary" onClick={() => finish(true)}>
            I understand the risks
          </Button>
        </div>
      </Dialog>
    </DisclosureContext.Provider>
  );
}

function useDisclosure(): Disclosure {
  const v = useContext(DisclosureContext);
  if (!v) throw new Error("disclosure hooks outside DisclosureProvider");
  return v;
}

export const useShowDisclosure = () => useDisclosure().show;
export const useRiskAcknowledgement = () => useDisclosure().acknowledge;

/** Opens the risk disclosure. `quiet` sets it in the text color, as in the footer, where no link stands out. */
export function DisclosureLink({ children = "Risk disclosure", quiet = false }: { children?: ReactNode; quiet?: boolean }) {
  const show = useShowDisclosure();
  return (
    <TextButton quiet={quiet} onClick={show}>
      {children}
    </TextButton>
  );
}

function RiskText() {
  const params = useNetwork().config.data?.market.params;
  const band = params ? percentBps(params.maxMoveBps) : null;
  // Solana's target slot time is 400 ms, so the window in minutes is approximate.
  const decay = params ? `${integer(params.premiumDecaySlots)} slots (about ${Math.round((params.premiumDecaySlots * 0.4) / 60)} minutes)` : "the premium window";
  return (
    <div className={s.text}>
      <section>
        <h3>Test network, test token</h3>
        <p>
          Test USDC has no value and cannot be redeemed. The programs are unaudited prototypes. The trading engine is a
          modified open-source engine. Two of the original's formal proofs needed changes for it, one of them now
          guarantees less, and no proof covers the added code. It is not formally verified.
        </p>
      </section>
      <section>
        <h3>Where the price comes from</h3>
        <p>
          Between transfers the mark comes only from this market&rsquo;s own trades. It can be wrong for a long time
          and it can get stuck. No estimated valuation is ever used. When an officially disclosed transfer fee is asserted on
          UMA&rsquo;s optimistic oracle, nobody disputes it within the challenge period (or UMA&rsquo;s vote confirms it),
          and Wormhole carries it to Solana, the on-chain oracle moves the mark to that fee and every open position gains
          or loses the difference.
          The market keeps trading after a transfer. Most transfers never disclose a fee; without one the market has
          no outside reference at all.
        </p>
      </section>
      <section>
        <h3>You may not be able to exit</h3>
        <p>
          Trades in this app must be within {band ?? "the trade band"} of the mark. If opinions move further away, nobody may take the other side, and
          you may be unable to close your position until the next official transfer, or ever. Closing always needs a
          counterparty; there is no market close that always works.
        </p>
      </section>
      <section>
        <h3>Losses, liquidation and reduced profits</h3>
        <p>
          Positions are 1x: you put up the full value of the position. A short loses when the mark rises and can be
          liquidated. Profits are paid only from the losing side&rsquo;s collateral; there is no insurance fund. If
          the losers run out of collateral, winning positions, long or short, can be reduced by auto-deleveraging
          (ADL) and paid less than the full move. Losers can withdraw collateral above their initial margin before
          the mark moves, which leaves winners only the losers&rsquo; initial margin to rely on.
        </p>
      </section>
      <section>
        <h3>Who controls the market</h3>
        <p>
          No key sets the mark: an on-chain oracle program computes it. A centralized service run by the operator, the
          guardian, sends the oracle&rsquo;s updates (anybody can), sets the open-interest cap, starts wind-downs and
          reopens a market after a deficit reset. A transfer fee is true when nobody disputes it on UMA within the
          challenge period: a false fee that nobody disputes in time is applied as if it were true. UMA&rsquo;s voters
          decide a dispute, and the Wormhole guardians (one key on this test network) could sign any fee. A wrong fee
          cannot be undone, and liquidated positions do not come back. The operator&rsquo;s admin key can replace the
          oracle, upgrade all four programs and mint the test token.
        </p>
      </section>
      <section>
        <h3>Slow price discovery and early information</h3>
        <p>
          The mark moves at most {band ?? "the trade band"} per {decay}, and only while someone
          keeps trading at the edge of the trade band. The trader who pushes it pays a price-impact fee, so the mark
          will not follow news in time. Wash trading is made expensive, not prevented. Whoever reads a transfer filing
          first can trade against resting orders at the old mark. An asserted fee is public for the whole challenge period,
          and the market stays open until the fee reaches Solana.
        </p>
      </section>
      <section>
        <h3>What this app enforces</h3>
        <p>
          The programs enforce margin, fees, liquidation, the open-interest cap and the trade band for every trade this app
          sends. Restrictions in this app, such as disabled buttons, are conveniences, not security. The chain turns new
          positions off by setting the open-interest cap to its minimum of 0.000001 units, so positions of that dust size
          stay possible before the opening and during a transfer fixing. During a transfer fixing the chain cannot block
          closing or withdrawing free collateral.
        </p>
      </section>
      <section>
        <h3>Known gaps in the prototype</h3>
        <ul>
          <li>The operator&rsquo;s service liquidates by auto-deleveraging only; nobody runs takeover liquidations.</li>
          <li>The deficit reset is only partly tested.</li>
          <li>The operator&rsquo;s service keeps its state in files and its admin key in plain text on its server.</li>
          <li>One service relays transfer fees from UMA to Solana. If it stops, anybody can relay, but nobody does so automatically.</li>
          <li>Each market has its own Dex on the same programs and test-USDC mint: collateral in one market does not back a position in another.</li>
          <li>Two browser tabs of one wallet can overwrite each other&rsquo;s limit order: the order program reuses an occupied slot.</li>
          <li>The legal classification of this product has not been examined.</li>
        </ul>
      </section>
    </div>
  );
}
