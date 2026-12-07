// The connected wallet's trading account and wallet balances, under the ticket. Every number comes from one chain
// snapshot (SDK readUserSnapshot). Rows that need data keep their place with a skeleton while it loads.
import { useWallet } from "@solana/wallet-adapter-react";
import type { ReactNode } from "react";
import { oncePer, percentBps, shortAddress, sol, usdc, withSign } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useFundsSlot } from "../lib/fundsSlot";
import { netDeposits } from "../lib/pnl";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot, useWalletHistory } from "../network/queries";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { Failure, Skeleton, Stale } from "../ui/states";
import { ChevronDown } from "../ui/icons";
import { Term } from "../ui/Tip";
import { NotDerived, Pnl } from "./derived";
import { grantText, useFaucet } from "./faucet";
import { useFunds } from "./Funds";
import { useSetup } from "./setup";
import { SetupSteps } from "./SetupSteps";
import s from "./AccountPanel.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

export function AccountPanel() {
  const { publicKey } = useWallet();
  const { config, network, chain } = useNetwork();
  const accounts = useTradingAccounts(publicKey);
  const snapshot = useUserSnapshot(publicKey);
  const openFunds = useFunds();
  const setup = useSetup();
  const net = netDeposits(useWalletHistory(publicKey).data, useFundsSlot(publicKey?.toBase58() ?? null, chain?.market.toBase58() ?? null));

  if (!publicKey) {
    return (
      <section className={s.panel} aria-labelledby="account-title">
        <h2 id="account-title" className={s.title}>
          Get started
        </h2>
        <SetupSteps next="connect" />
      </section>
    );
  }

  const failure = accounts.error ?? snapshot.error;
  const snap = snapshot.data;
  // Until the account holds collateral, the panel shows the steps instead of balances of zero.
  const pf = setup.next === "ready" ? (snap?.portfolio ?? null) : null;
  const address = accounts.data?.portfolio?.toBase58() ?? null;
  const link = address ? explorerUrl("address", address, network, config.data?.rpcUrl) : null;
  const loading = <Skeleton width="10ch" />;
  const mmBps = config.data?.market.params.mmBps;
  const mm = mmBps !== undefined ? percentBps(mmBps) : null;

  return (
    <section className={s.panel} aria-labelledby="account-title">
      <div className={s.head}>
        <h2 id="account-title" className={s.title}>
          {pf || !snap ? "Account" : "Get started"}
        </h2>
        {pf && (
        <div className={s.actions}>
          <Button size="sm" onClick={() => openFunds("deposit")} disabled={!pf}>
            Deposit
          </Button>
          <Button size="sm" onClick={() => openFunds("withdraw")} disabled={!pf || pf.withdrawable === 0n}>
            Withdraw
          </Button>
        </div>
        )}
      </div>
      {snap && <Stale error={snapshot.isError ? snapshot.error : null} what="Balances not updated" />}
      {failure && !snap ? (
        <Failure title="Account unavailable" compact error={failure} />
      ) : (
        <>
          {pf ? (
            <>
              <dl className={s.rows}>
                <Row label="Equity" value={<AnimatedNumber text={usdc(pf.equity)} value={pf.equity} />} unit="USDC" />
                <Row
                  label={<Term definition="Collateral above the initial margin, rounded down, as of the last settlement. If the mark moved since, slightly less can be available.">Withdrawable</Term>}
                  value={<AnimatedNumber text={usdc(pf.withdrawable, "floor")} value={pf.withdrawable} />}
                  unit="USDC"
                />
                <Row
                  label={<Term definition="Derived: equity minus deposits plus withdrawals, from this wallet's indexed history. Shown only when that history reaches back to the account creation. Pending profit counts once it settles into equity.">P&L since deposit</Term>}
                  value={net.ok ? <Pnl value={pf.equity - net.value} /> : <NotDerived reason={net.reason} />}
                  unit={net.ok ? "USDC" : undefined}
                />
                {pf.position && pf.position.pendingProfit !== 0n && (
                  <Row
                    label={<Term definition="Profit credited to your position. It moves into your equity once the losing side has settled.">Pending profit</Term>}
                    value={<Num>{withSign(pf.position.pendingProfit, usdc(pf.position.pendingProfit))}</Num>}
                    unit="USDC"
                  />
                )}
              </dl>
              {/* Margins and the address are details at 1x: collapsed, one click away, read by tests and screen readers. */}
              <details className={s.more}>
                <summary className={s.summary}>
                  Margin and address <ChevronDown className={s.chevron} />
                </summary>
                <dl className={s.rows}>
                  <Row label={<Term definition="Collateral locked by your position: 100% of its value at the mark (1x). It cannot be withdrawn.">Initial margin</Term>} value={<Num>{usdc(pf.initialMargin)}</Num>} unit="USDC" />
                  <Row
                    label={<Term definition={`${mm ?? "A share"} of your position's value at the mark. Below it, the position can be liquidated: another trader takes it over, or it closes at the mark against the other side (auto-deleveraging).`}>Maintenance margin</Term>}
                    value={<Num>{usdc(pf.maintenanceMargin)}</Num>}
                    unit="USDC"
                  />
                  {/* Shown only when it differs from the maintenance margin it normally equals. */}
                  {pf.position && pf.lockedMm !== pf.maintenanceMargin && (
                    <Row
                      label={<Term definition="The part of your equity the program has set aside as maintenance margin. It counts in your equity but cannot be withdrawn.">Locked margin</Term>}
                      value={<Num>{usdc(pf.lockedMm)}</Num>}
                      unit="USDC"
                    />
                  )}
                  <Row label="Address" value={address ? link ? <a href={link} target="_blank" rel="noopener noreferrer">{shortAddress(address)}</a> : shortAddress(address) : loading} />
                </dl>
              </details>
            </>
          ) : snap && !accounts.isPending && setup.next !== null ? (
            <SetupSteps next={setup.next} />
          ) : (
            // Loading: the loaded block's three rows and its disclosure row, so nothing below moves.
            <div className={s.reserve} aria-hidden="true">
              <dl className={s.rows}>
                <Row label="Equity" value={loading} />
                <Row label="Withdrawable" value={loading} />
                <Row label="P&L since deposit" value={loading} />
              </dl>
            </div>
          )}
          <h3 className={s.subhead}>Wallet</h3>
          <dl className={s.rows}>
            <Row label="Test USDC" value={snap ? <Num>{usdc(snap.usdc, "floor")}</Num> : loading} unit={snap ? "USDC" : undefined} />
            <Row label="SOL" value={snap ? <Num>{sol(snap.lamports)}</Num> : loading} unit={snap ? "SOL" : undefined} />
          </dl>
        </>
      )}
      {/* While getting funds is the next step, the ticket's main button is the faucet: it is not offered twice. */}
      {setup.next !== "funds" && setup.next !== null && <TestFaucet />}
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

/** Test facility: the operator's faucet sends test USDC (and SOL for fees where allowed). */
function TestFaucet() {
  const { publicKey } = useWallet();
  const { config, network } = useNetwork();
  const grant = useFaucet(publicKey);
  const info = config.data?.faucet;
  // On a local validator SOL is airdropped with every grant; elsewhere only once, to a wallet with almost no SOL.
  const local = network?.kind === "test" && network.name === "localnet";
  if (!info) return null;
  if (!info.enabled) return <p className={s.note}>The test faucet is off on this deployment.</p>;
  return (
    <div className={s.faucet}>
      <p className={s.faucetText}>
        <span className={s.faucetTitle}>Test faucet</span>
        <span className={s.note}>
          {grantText(BigInt(info.usdc), local ? BigInt(info.solLamports) : 0n)}, {oncePer(info.cooldownSeconds)}.
          {!local && BigInt(info.solLamports) > 0n && ` A wallet without SOL also gets ${sol(BigInt(info.solLamports))} SOL for fees, once.`}
        </span>
      </p>
      <Button size="sm" onClick={() => grant.mutate()} loading={grant.isPending}>
        Get test funds
      </Button>
    </div>
  );
}
