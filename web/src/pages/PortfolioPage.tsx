// The connected wallet across markets (DESIGN.md 10.6): one overview of the account with its actions, then the
// position, open orders and activity. Every number is read from chain or derived from indexed on-chain history.
import { useWallet } from "@solana/wallet-adapter-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { sol, usdc } from "../lib/format";
import { useFundsSlot } from "../lib/fundsSlot";
import { netDeposits } from "../lib/pnl";
import { ActivityList } from "../market/ActivityList";
import { NotDerived, Pnl } from "../market/derived";
import { useSetup } from "../market/setup";
import { useFaucet } from "../market/faucet";
import { useFunds } from "../market/Funds";
import { Orders, Positions } from "../market/MarketTabs";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot, useWalletHistory } from "../network/queries";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { MarketSelect } from "../markets/MarketSelect";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Skeleton, Stale } from "../ui/states";
import { Term } from "../ui/Tip";
import { useWalletUi } from "../wallet/walletUi";
import s from "./PortfolioPage.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

export function PortfolioPage() {
  const { publicKey } = useWallet();
  const { openConnect } = useWalletUi();
  return (
    <div className={s.page}>
      <PageHeader title="Portfolio" actions={<MarketSelect />} />
      {publicKey ? (
        <>
          <Overview />
          <Sections />
        </>
      ) : (
        <section className={s.overview} aria-label="Account overview">
        <Empty title="No wallet connected" compact action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>}>
          Connect a wallet to see your balances, positions and history.
        </Empty>
        </section>
      )}
    </div>
  );
}

/**
 * Position, orders and activity render together once the chain snapshot is read. Until then one placeholder stands
 * for all three, so the sections appear in place instead of pushing each other down as each one loads.
 */
function Sections() {
  const { publicKey } = useWallet();
  const snapshot = useUserSnapshot(publicKey);
  const accounts = useTradingAccounts(publicKey);
  if (!snapshot.data && !snapshot.isError && !accounts.isError)
    return (
      <div className={s.sectionsLoading} aria-busy="true">
        <Skeleton width="10ch" className={s.sectionTitle} />
        <Skeleton width="100%" lines={3} />
      </div>
    );
  return (
    <>
      <Section id="positions" title="Position">
        <Positions showMarket />
      </Section>
      <Section id="orders" title="Open orders">
        <Orders showMarket />
      </Section>
      <Section id="activity" title="Activity">
        <ActivityList />
      </Section>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Equity first, then withdrawable, the derived P&L since deposit and the wallet, with the actions that change them. */
function Overview() {
  const { publicKey } = useWallet();
  const { config } = useNetwork();
  const accounts = useTradingAccounts(publicKey).data;
  const snapshot = useUserSnapshot(publicKey);
  const snap = snapshot.data;
  const net = netDeposits(useWalletHistory(publicKey).data, useFundsSlot(publicKey?.toBase58() ?? null));
  const openFunds = useFunds();
  const faucet = useFaucet(publicKey);
  const setup = useSetup();
  const pf = snap?.portfolio ?? null;
  const none = accounts !== undefined && !accounts.portfolio;
  const value = (v: ReactNode, width = "10ch") => (snap ? v : <Skeleton width={width} />);

  return (
    <section className={s.overview} aria-label="Account overview">
      {snap && <Stale error={snapshot.isError ? snapshot.error : null} what="Balances not updated" />}
      <dl className={s.stats}>
        <div className={s.main}>
          <dt>Equity</dt>
          <dd>{value(pf ? <><AnimatedNumber text={usdc(pf.equity)} value={pf.equity} /> <span className={s.unit}>USDC</span></> : none ? <span className={s.muted}>No trading account</span> : "—", "12ch")}</dd>
        </div>
        <div>
          <dt>
            <Term definition="Collateral above the initial margin, rounded down, as of the last settlement.">Withdrawable</Term>
          </dt>
          <dd>{value(pf ? <><AnimatedNumber text={usdc(pf.withdrawable, "floor")} value={pf.withdrawable} /> <span className={s.unit}>USDC</span></> : "—")}</dd>
        </div>
        <div>
          <dt>
            <Term definition="Derived: equity minus deposits plus withdrawals, from this wallet's indexed history. Shown only when that history reaches back to the account creation.">P&L since deposit</Term>
          </dt>
          <dd>{value(!pf ? "—" : net.ok ? <><Pnl value={pf.equity - net.value} /> <span className={s.unit}>USDC</span></> : <NotDerived reason={net.reason} />)}</dd>
        </div>
        <div>
          <dt>Wallet</dt>
          <dd>
            {value(<><Num>{usdc(snap?.usdc ?? 0n, "floor")}</Num> <span className={s.unit}>test USDC</span></>)}
            <span className={s.sub}>{snap ? <><Num>{sol(snap.lamports)}</Num> SOL for fees</> : <Skeleton width="10ch" />}</span>
          </dd>
        </div>
      </dl>
      <div className={s.actions}>
        <Button variant="primary" onClick={() => openFunds("deposit")} disabled={!pf}>
          Deposit
        </Button>
        <Button onClick={() => openFunds("withdraw")} disabled={!pf || pf.withdrawable === 0n}>
          Withdraw
        </Button>
        {config.data?.faucet.enabled && (
          <Button variant="ghost" onClick={() => faucet.mutate()} loading={faucet.isPending}>
            Get test funds
          </Button>
        )}
      </div>
      {setup.next !== "ready" && setup.next !== null && setup.next !== "funds" && config.data && (
        <p className={s.note}>
          Next step: {setup.next === "account" ? "create your trading account" : "deposit test USDC"} on the <Link to={`/markets/${config.data.market.slug}`}>market page</Link>.
        </p>
      )}
    </section>
  );
}
