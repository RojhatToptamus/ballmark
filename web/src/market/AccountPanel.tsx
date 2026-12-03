// The connected wallet's trading account and wallet balances, under the ticket. Every number comes from one chain
// snapshot (SDK readUserSnapshot).
import type { FaucetResult, FaucetSolSkipped } from "@ballmark/sdk/api-types";
import { useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { api, ApiFailure } from "../lib/api";
import { describeFailure } from "../lib/failure";
import { duration, percentBps, shortAddress, sol, usdc, withSign } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot, useWalletHistory } from "../network/queries";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { Delayed, Empty, Failure, Skeleton } from "../ui/states";
import { Term } from "../ui/Tip";
import { netDeposits } from "../lib/pnl";
import { NotDerived, Pnl } from "./derived";
import { useFunds } from "./Funds";
import s from "./AccountPanel.module.css";

export function AccountPanel() {
  const { publicKey } = useWallet();
  const { config, network } = useNetwork();
  const accounts = useTradingAccounts(publicKey);
  const snapshot = useUserSnapshot(publicKey);
  const openFunds = useFunds();
  const net = netDeposits(useWalletHistory(publicKey).data);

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

  const failure = accounts.error ?? snapshot.error;
  const snap = snapshot.data;
  const pf = snap?.portfolio ?? null;
  const address = accounts.data?.portfolio?.toBase58() ?? null;
  const link = address ? explorerUrl("address", address, network, config.data?.rpcUrl) : null;
  const loading = <Skeleton width={72} />;
  const mmBps = config.data?.market.params.mmBps;
  const mm = mmBps !== undefined ? percentBps(mmBps) : null;

  return (
    <section className={s.panel} aria-labelledby="account-title">
      <div className={s.head}>
        <h2 id="account-title" className={s.title}>
          Account
        </h2>
        {pf && (
          <div className={s.actions}>
            <Button size="sm" onClick={() => openFunds("deposit")}>
              Deposit
            </Button>
            <Button size="sm" onClick={() => openFunds("withdraw")} disabled={pf.withdrawable === 0n}>
              Withdraw
            </Button>
          </div>
        )}
      </div>
      {snap && snapshot.isError && <Delayed>Balances not updated: {describeFailure(snapshot.error)}</Delayed>}
      {failure && !snap ? (
        <Failure title="Account unavailable" compact>
          {describeFailure(failure)}
        </Failure>
      ) : (
        <>
          <h3 className={s.subhead}>Trading account</h3>
          <dl className={s.rows}>
            {pf && (
              <>
                <Row label={<Term definition="Your collateral with profit and loss settled so far. Positions are valued at the mark.">Equity</Term>} value={<Num>{usdc(pf.equity)}</Num>} unit="USDC" />
                <Row
                  label={<Term definition="Equity minus deposits plus withdrawals, from this wallet's indexed history. Shown only when that history reaches back to the account creation. Pending profit counts once it settles into equity.">P&L since deposit (derived)</Term>}
                  value={net.ok ? <Pnl value={pf.equity - net.value} /> : <NotDerived reason={net.reason} />}
                  unit={net.ok ? "USDC" : undefined}
                />
                {pf.position && pf.position.pendingProfit !== 0n && (
                  <Row
                    label={<Term definition="Profit credited to your position that moves into your equity once the losing side has settled.">Pending profit</Term>}
                    value={<Num>{withSign(pf.position.pendingProfit, usdc(pf.position.pendingProfit))}</Num>}
                    unit="USDC"
                  />
                )}
                <Row label={<Term definition="Collateral locked by your position: 100% of its value at the mark (1x). It cannot be withdrawn.">Initial margin</Term>} value={<Num>{usdc(pf.initialMargin)}</Num>} unit="USDC" />
                {pf.position && mm && (
                  <Row
                    label={<Term definition={`${mm} of your position's value at the mark. Below it, another trader can take your position over; below half of it, it can be liquidated.`}>Maintenance margin</Term>}
                    value={<Num>{usdc(pf.maintenanceMargin)}</Num>}
                    unit="USDC"
                  />
                )}
                {/* Shown only when it differs from the maintenance margin it normally equals. */}
                {pf.position && pf.lockedMm !== pf.maintenanceMargin && (
                  <Row
                    label={<Term definition="The part of your equity the program has set aside as maintenance margin. It counts in your equity but cannot be withdrawn.">Locked margin</Term>}
                    value={<Num>{usdc(pf.lockedMm)}</Num>}
                    unit="USDC"
                  />
                )}
                <Row label={<Term definition="Collateral above the initial margin, as of the last settlement. If the mark moved since, slightly less may be available.">Withdrawable</Term>} value={<Num>{usdc(pf.withdrawable, "floor")}</Num>} unit="USDC" />
              </>
            )}
            <Row
              label="Address"
              value={
                accounts.isPending ? (
                  loading
                ) : address ? (
                  link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer">
                      {shortAddress(address)}
                    </a>
                  ) : (
                    shortAddress(address)
                  )
                ) : (
                  <span className={s.muted}>Not created</span>
                )
              }
            />
          </dl>
          <h3 className={s.subhead}>Wallet</h3>
          <dl className={s.rows}>
            <Row label="Test USDC" value={snap ? <Num>{usdc(snap.usdc, "floor")}</Num> : loading} unit="USDC" />
            <Row label="SOL" value={snap ? <Num>{sol(snap.lamports)}</Num> : loading} unit="SOL" />
          </dl>
        </>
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

/** Why a grant came without SOL. Null when the faucet gives no SOL on this deployment, which its description says. */
const SOL_SKIPPED: Record<FaucetSolSkipped, string | null> = {
  disabled: null,
  already_received: "No SOL this time: this wallet already received SOL from the faucet.",
  wallet_has_sol: "No SOL this time: this wallet already holds SOL for fees.",
  hourly_cap: "No SOL this time: the faucet reached its hourly limit for SOL. Try again later.",
  admin_reserve: "No SOL this time: the faucet's SOL is running low.",
};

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
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["snapshot"] }),
  });
  const info = config.data?.faucet;
  // On a local validator SOL is airdropped with every grant; elsewhere only once, to a wallet with almost no SOL.
  const local = network?.kind === "test" && network.name === "localnet";
  if (!info) return null;
  if (!info.enabled) return <p className={s.note}>The test faucet is off on this deployment.</p>;

  return (
    <div className={s.faucet}>
      <div className={s.faucetHead}>
        <p className={s.faucetText}>
          <span className={s.faucetTitle}>Test faucet</span>
          <span className={s.note}>
            {local ? grantText(BigInt(info.usdc), BigInt(info.solLamports)) : grantText(BigInt(info.usdc), 0n)} per request, once every{" "}
            {duration(info.cooldownSeconds)}.{" "}
            {!local && BigInt(info.solLamports) > 0n && `A wallet with almost no SOL also gets ${sol(BigInt(info.solLamports))} SOL for fees, once. `}
            Test funds have no value.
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
            {grant.data.solSkipped && SOL_SKIPPED[grant.data.solSkipped] && <>{SOL_SKIPPED[grant.data.solSkipped]} </>}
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
