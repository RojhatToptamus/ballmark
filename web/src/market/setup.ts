// The first journey on a test network: connect a wallet, get test funds, create the trading account, deposit. One
// place decides which step comes next, from the wallet's chain snapshot, so the ticket, the account panel, the phone's
// trade bar and the portfolio always name the same step.
import { createTradingAccountIxs } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery } from "@tanstack/react-query";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot } from "../network/queries";

export type SetupStep = "connect" | "funds" | "account" | "deposit";
export const SETUP_STEPS: SetupStep[] = ["connect", "funds", "account", "deposit"];

/** Network fees of one transaction with room to spare, for the SOL check before account creation. */
export const FEE_RESERVE_LAMPORTS = 20_000n;

export interface Setup {
  /** The next step, or "ready" once the trading account holds collateral (or a position). Null while reading. */
  next: SetupStep | "ready" | null;
  /** Rent of the trading account in lamports, once read; only while the account does not exist. */
  rent: bigint | null;
  /** True when the account cost could not be read. */
  rentFailed: boolean;
}

export function useSetup(): Setup {
  const { connection, chain } = useNetwork();
  const { publicKey } = useWallet();
  const keys = useTradingAccounts(publicKey).data;
  const snap = useUserSnapshot(publicKey).data;
  const needsAccount = publicKey !== null && !!keys && (!keys.portfolio || !keys.book);
  const creation = useQuery({
    queryKey: ["createAccount", publicKey?.toBase58(), chain?.dex.toBase58()],
    queryFn: () => createTradingAccountIxs(connection!, chain!, publicKey!),
    enabled: needsAccount && connection !== null && chain !== null,
    staleTime: 30_000,
  });
  const rent = needsAccount ? (creation.data?.rentLamports ?? null) : null;
  const base = { rent, rentFailed: creation.isError };
  if (!publicKey) return { next: "connect", ...base };
  if (!keys || !snap) return { next: null, ...base };
  const portfolio = snap.portfolio;
  const funded = portfolio !== null && (portfolio.equity > 0n || portfolio.position !== null);
  if (funded) return { next: "ready", ...base };
  if (needsAccount) {
    if (rent === null) return { next: creation.isError ? "account" : null, ...base };
    // SOL pays the account's rent; test USDC is needed one step later. One faucet grant gives both.
    const enoughSol = snap.lamports >= rent + FEE_RESERVE_LAMPORTS;
    return { next: enoughSol && snap.usdc > 0n ? "account" : "funds", ...base };
  }
  return { next: snap.usdc > 0n ? "deposit" : "funds", ...base };
}

/** Steps before `step` are done, `step` is next, the rest follow. */
export const stepState = (step: SetupStep, next: SetupStep | "ready" | null): "done" | "next" | "todo" =>
  next === "ready" || (next !== null && SETUP_STEPS.indexOf(step) < SETUP_STEPS.indexOf(next)) ? "done" : step === next ? "next" : "todo";
