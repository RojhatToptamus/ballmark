// The connected wallet in this market: a summary row first, then the position, open orders, activity and the
// account. Every number is read from chain or derived from indexed on-chain history.
import { useWallet } from "@solana/wallet-adapter-react";
import { usdc } from "../lib/format";
import { netDeposits } from "../lib/pnl";
import { AccountPanel } from "../market/AccountPanel";
import { ActivityList } from "../market/ActivityList";
import { ConnectFirst } from "../market/ConnectFirst";
import { Orders, Positions } from "../market/MarketTabs";
import { NotDerived, Pnl } from "../market/derived";
import { useUserSnapshot, useWalletHistory } from "../network/queries";
import { Num } from "../ui/Num";
import { Term } from "../ui/Tip";
import { Skeleton } from "../ui/states";
import s from "./pages.module.css";

export function PortfolioPage() {
  const { publicKey } = useWallet();
  return (
    <div className={s.page}>
      <h1 className="visually-hidden">Portfolio</h1>
      {publicKey ? (
        <>
          <Summary />
          <div className={s.columns}>
            <div className={s.stack}>
              <section className={s.section} aria-labelledby="positions-title">
                <h2 id="positions-title" className={s.sectionTitle}>
                  Position
                </h2>
                <Positions />
              </section>
              <section className={s.section} aria-labelledby="orders-title">
                <Orders
                  title={
                    <h2 id="orders-title" className={s.sectionTitle}>
                      Open orders
                    </h2>
                  }
                />
              </section>
              <section className={s.section} aria-labelledby="activity-title">
                <h2 id="activity-title" className={s.sectionTitle}>
                  Activity
                </h2>
                <ActivityList />
              </section>
            </div>
            <AccountPanel />
          </div>
        </>
      ) : (
        <ConnectFirst what="your balances and history" />
      )}
    </div>
  );
}

/** Equity first, then what can be withdrawn, the P&L since deposit (derived) and the wallet's test USDC. */
function Summary() {
  const { publicKey } = useWallet();
  const snap = useUserSnapshot(publicKey).data;
  const net = netDeposits(useWalletHistory(publicKey).data);
  const pf = snap?.portfolio ?? null;
  const loading = <Skeleton width={96} height={20} />;
  return (
    <dl className={s.summary} aria-label="Portfolio summary">
      <div className={s.summaryMain}>
        <dt>Equity</dt>
        <dd>{snap ? pf ? <><Num>{usdc(pf.equity)}</Num> <span className={s.unit}>USDC</span></> : "No trading account" : loading}</dd>
      </div>
      <div>
        <dt>Withdrawable</dt>
        <dd>{snap ? pf ? <><Num>{usdc(pf.withdrawable, "floor")}</Num> <span className={s.unit}>USDC</span></> : "—" : loading}</dd>
      </div>
      <div>
        <dt>
          <Term definition="Equity minus deposits plus withdrawals, from this wallet's indexed history. Shown only when that history reaches back to the account creation.">P&L since deposit (derived)</Term>
        </dt>
        <dd>{!snap ? loading : !pf ? "—" : net.ok ? <><Pnl value={pf.equity - net.value} /> <span className={s.unit}>USDC</span></> : <NotDerived reason={net.reason} />}</dd>
      </div>
      <div>
        <dt>Wallet test USDC</dt>
        <dd>{snap ? <><Num>{usdc(snap.usdc, "floor")}</Num> <span className={s.unit}>USDC</span></> : loading}</dd>
      </div>
    </dl>
  );
}
