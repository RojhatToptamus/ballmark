import { useWallet } from "@solana/wallet-adapter-react";
import { AccountPanel } from "../market/AccountPanel";
import { ActivityList } from "../market/ActivityList";
import { ConnectFirst } from "../market/ConnectFirst";
import { Orders, Positions } from "../market/MarketTabs";
import s from "./pages.module.css";

export function PortfolioPage() {
  const { publicKey } = useWallet();
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>Portfolio</h1>
        <p className={s.lead}>Your balances and the on-chain history of this wallet in this market.</p>
      </header>
      {publicKey ? (
        <div className={s.columns}>
          <div className={s.stack}>
            <section className={s.section} aria-labelledby="positions-title">
              <h2 id="positions-title" className={s.sectionTitle}>
                Position
              </h2>
              <Positions />
            </section>
            <section className={s.section} aria-labelledby="orders-title">
              <h2 id="orders-title" className={s.sectionTitle}>
                Open orders
              </h2>
              <Orders />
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
      ) : (
        <ConnectFirst what="your balances and history" />
      )}
    </div>
  );
}
