// The connected wallet's balances and trading account, under the ticket.
import { useWallet } from "@solana/wallet-adapter-react";
import type { ReactNode } from "react";
import { describeFailure } from "../lib/failure";
import { fixed, shortAddress, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useSolBalance, useTokenBalance, useTradingAccounts } from "../network/queries";
import { Num } from "../ui/Num";
import { Empty, Failure, Skeleton } from "../ui/states";
import { Term } from "../ui/Tip";
import s from "./AccountPanel.module.css";

/** Lamports as SOL with up to four decimals, rounded down. */
const sol = (lamports: bigint) => fixed(lamports / 1_000n, 4, "floor").replace(/\.?0+$/, "");

export function AccountPanel() {
  const { publicKey } = useWallet();
  const { config, network } = useNetwork();
  const accounts = useTradingAccounts(publicKey);
  const solBalance = useSolBalance(publicKey);
  const tokenBalance = useTokenBalance(accounts.data?.usdcAccount ?? null, config.data?.mint ?? null, publicKey);

  if (!publicKey) {
    return (
      <section className={s.panel} aria-labelledby="account-title">
        <h2 id="account-title" className={s.title}>
          Account
        </h2>
        <Empty title="No wallet connected" compact>
          Connect a wallet to see your balances and to trade.
        </Empty>
      </section>
    );
  }

  const portfolio = accounts.data?.portfolio;
  const portfolioLink = portfolio ? explorerUrl("address", portfolio, network, config.data?.rpcUrl) : null;

  return (
    <section className={s.panel} aria-labelledby="account-title">
      <h2 id="account-title" className={s.title}>
        Account
      </h2>
      {accounts.isError && !accounts.data ? (
        <Failure title="Trading account lookup unavailable" compact>
          {describeFailure(accounts.error)}
        </Failure>
      ) : (
        <dl className={s.rows}>
          <Row
            label={<Term definition="Holds your collateral and your position in this market. It belongs to your wallet; only you can trade or withdraw from it.">Trading account</Term>}
            value={
              accounts.isPending ? (
                <Skeleton width={96} />
              ) : portfolio ? (
                portfolioLink ? (
                  <a href={portfolioLink} target="_blank" rel="noreferrer">
                    {shortAddress(portfolio)}
                  </a>
                ) : (
                  shortAddress(portfolio)
                )
              ) : (
                <span className={s.muted}>Not created</span>
              )
            }
          />
          <Row
            label={<Term definition="Test USDC in your wallet, not yet deposited. It is a test token with no value.">Wallet test USDC</Term>}
            value={tokenBalance.data !== undefined ? <Num>{usdc(tokenBalance.data, "floor")}</Num> : tokenBalance.isError ? <span className={s.muted}>Unavailable</span> : <Skeleton width={72} />}
            unit="USDC"
          />
          <Row
            label={<Term definition="Pays the network fees of your transactions.">Wallet SOL</Term>}
            value={solBalance.data !== undefined ? <Num>{sol(solBalance.data)}</Num> : solBalance.isError ? <span className={s.muted}>Unavailable</span> : <Skeleton width={56} />}
            unit="SOL"
          />
        </dl>
      )}
    </section>
  );
}

function Row({ label, value, unit }: { label: ReactNode; value: ReactNode; unit?: string }) {
  return (
    <div className={s.row}>
      <dt>{label}</dt>
      <dd>
        {value}
        {unit && <span className={s.unit}> {unit}</span>}
      </dd>
    </div>
  );
}
