// The connected wallet's balances and trading account, under the ticket. Every number is read from chain.
import type { FaucetResult } from "@ballmark/sdk/api-types";
import { useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api, ApiFailure } from "../lib/api";
import { describeFailure } from "../lib/failure";
import { duration, fixed, shortAddress, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useSolBalance, useTradingAccounts, useWalletUsdc } from "../network/queries";
import { Button } from "../ui/Button";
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
  const walletUsdc = useWalletUsdc(publicKey);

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

  const portfolio = accounts.data?.portfolio?.toBase58() ?? null;
  const portfolioLink = portfolio ? explorerUrl("address", portfolio, network, config.data?.rpcUrl) : null;

  return (
    <section className={s.panel} aria-labelledby="account-title">
      <h2 id="account-title" className={s.title}>
        Account
      </h2>
      {accounts.isError && !accounts.data ? (
        <Failure title="Trading account lookup failed" compact>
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
                  <a href={portfolioLink} target="_blank" rel="noopener noreferrer">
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
            value={walletUsdc.data !== undefined ? <Num>{usdc(walletUsdc.data, "floor")}</Num> : walletUsdc.isError ? <span className={s.muted}>Unavailable</span> : <Skeleton width={72} />}
            unit="USDC"
          />
          <Row
            label={<Term definition="Pays the network fees of your transactions.">Wallet SOL</Term>}
            value={solBalance.data !== undefined ? <Num>{sol(solBalance.data)}</Num> : solBalance.isError ? <span className={s.muted}>Unavailable</span> : <Skeleton width={56} />}
            unit="SOL"
          />
        </dl>
      )}
      <TestFaucet owner={publicKey} />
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

const grantText = (usdcE6: bigint, lamports: bigint) => `${usdc(usdcE6)} test USDC${lamports > 0n ? ` and ${sol(lamports)} SOL` : ""}`;

function faucetFailure(e: unknown): string {
  if (e instanceof ApiFailure && e.status === 429 && e.retryAfterSeconds !== undefined) return `The test faucet is at its limit. Try again in ${duration(e.retryAfterSeconds)}.`;
  if (e instanceof ApiFailure && e.status === 403) return "The test faucet is off on this deployment.";
  return describeFailure(e);
}

/** Test facility: the operator's faucet sends test USDC (and SOL on a local validator). Balances are re-read after. */
function TestFaucet({ owner }: { owner: PublicKey }) {
  const { config, network } = useNetwork();
  const queryClient = useQueryClient();
  const grant = useMutation<FaucetResult, unknown>({
    mutationFn: () => api.faucet(owner.toBase58()),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["walletUsdc"] }), queryClient.invalidateQueries({ queryKey: ["sol"] })]),
  });
  const info = config.data?.faucet;
  if (!info) return null;
  if (!info.enabled) return <p className={s.note}>The test faucet is off on this deployment.</p>;

  return (
    <div className={s.faucet}>
      <div className={s.faucetHead}>
        <p className={s.faucetText}>
          <span className={s.faucetTitle}>Test faucet</span>
          <span className={s.note}>
            {grantText(BigInt(info.usdc), BigInt(info.solLamports))} per request, once every {duration(info.cooldownSeconds)}. Test funds have no value.
          </span>
        </p>
        <Button size="sm" onClick={() => grant.mutate()} loading={grant.isPending}>
          Get test funds
        </Button>
      </div>
      <div aria-live="polite">
        {grant.isSuccess && (
          <p className={s.note}>
            Received {grantText(BigInt(grant.data.usdc), BigInt(grant.data.solLamports))}.{" "}
            {grant.data.signatures.map((sig, i) => {
              const link = explorerUrl("tx", sig, network, config.data?.rpcUrl);
              return link ? (
                <a key={sig} href={link} target="_blank" rel="noopener noreferrer" className={s.tx}>
                  Transaction {i + 1}
                </a>
              ) : null;
            })}
          </p>
        )}
        {grant.isError && (
          <p className={s.error} role="alert">
            {faucetFailure(grant.error)}
          </p>
        )}
      </div>
    </div>
  );
}
