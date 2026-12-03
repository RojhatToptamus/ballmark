// Transactions the user signs. Each runs through the SDK's sendAndConfirm (simulate, sign, send, confirm by polling)
// and shows its progress in a toast. After a confirmation the affected reads are fetched again from chain; nothing
// is applied optimistically.
import { describeFailure, sendAndConfirm, TxFailure, type TxStatus, type WalletSigner } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import type { TransactionInstruction } from "@solana/web3.js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useRef, useState } from "react";
import { explorerUrl } from "../lib/network";
import { CONFIG_MISMATCH, useNetwork } from "../network/NetworkProvider";
import { Close } from "../ui/icons";
import s from "./Toasts.module.css";

export interface TxJob {
  /** What the user does, in the words of the button that started it: "Deposit 1,000.00 USDC". */
  title: string;
  /** Number of transactions, sent one after another. Default 1. */
  count?: number;
  /** Instructions of transaction `i`, built just before it is sent, from the current chain state. */
  build: (i: number) => Promise<TransactionInstruction[]> | TransactionInstruction[];
}

type Step = "preparing" | TxStatus | "failed";
/** `failed` is the signature of a transaction that was signed but did not confirm; it may have run on chain. */
interface Toast { id: number; title: string; step: Step; index: number; count: number; signatures: string[]; failed: string | null; error: string | null }

const STEP_TEXT: Record<Step, string> = {
  preparing: "Preparing", simulating: "Checking", signing: "Waiting for signature", sending: "Sending", confirming: "Confirming",
  confirmed: "Confirmed", failed: "Failed",
};

/** Runs a job and resolves true when every transaction is confirmed. */
type Run = (job: TxJob) => Promise<boolean>;
const TxContext = createContext<Run | null>(null);

function failureText(e: unknown): string {
  if (e instanceof TxFailure) return describeFailure(e);
  return `The transaction could not be prepared. ${e instanceof Error ? e.message : String(e)}`;
}

export function TxProvider({ children }: { children: ReactNode }) {
  const { connection, network, config, mismatch, chainCheck } = useNetwork();
  const { publicKey, signTransaction, wallet } = useWallet();
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const update = useCallback((id: number, patch: Partial<Toast>) => setToasts((all) => all.map((t) => (t.id === id ? { ...t, ...patch } : t))), []);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const run = useCallback<Run>(async (job) => {
    const id = nextId.current++, count = job.count ?? 1;
    setToasts((all) => [...all, { id, title: job.title, step: "preparing", index: 0, count, signatures: [], failed: null, error: null }]);
    const signatures: string[] = [];
    // The signature of the transaction in flight, known once the wallet signed it.
    let signed: string | null = null;
    try {
      // Ballmark is a test-network prototype: nothing is signed until the RPC endpoint's genesis hash identifies a
      // test network. A failed or pending check fails closed.
      if (network?.kind !== "test") throw new Error("The network is not identified as a test network, so nothing is signed.");
      if (mismatch) throw new Error(mismatch);
      // The configuration's accounts must match the chain (verifyChainConfig) before anything is built or signed.
      if (!chainCheck?.ok) throw new Error(chainCheck ? `${CONFIG_MISMATCH}, so nothing is signed.` : "The deployment's configuration has not been checked against the chain yet, so nothing is signed.");
      if (!connection || !publicKey) throw new Error("Connect a wallet first.");
      if (!signTransaction) throw new Error("This wallet cannot sign transactions.");
      if (wallet && !wallet.adapter.supportedTransactionVersions?.has(0)) throw new Error("This wallet cannot sign version 0 transactions, which Ballmark uses.");
      const signer: WalletSigner = { publicKey, signTransaction };
      for (let i = 0; i < count; i++) {
        update(id, { index: i, step: "preparing" });
        const ixs = await job.build(i);
        // An empty transaction would still be signed and pay the network fee.
        if (ixs.length === 0) throw new Error("There is nothing to send.");
        signed = null;
        const { signature } = await sendAndConfirm(connection, signer, ixs, { onStatus: (step) => update(id, { step }), onSignature: (sig) => (signed = sig) });
        signatures.push(signature);
        update(id, { signatures: [...signatures] });
        // Re-read what changed. The next transaction does not wait for it: it is built from its own fresh reads.
        for (const k of ["snapshot", "tradingAccounts", "book", "state", "preview", "closePreview", "activity"]) void queryClient.invalidateQueries({ queryKey: [k] });
      }
      update(id, { step: "confirmed" });
      setTimeout(() => dismiss(id), 8_000);
      return true;
    } catch (e) {
      const partial = signatures.length ? ` ${signatures.length} of ${count} transactions were confirmed before this one.` : "";
      // Link the failed transaction only when it may have reached the chain: a refusal or a failed simulation sent nothing.
      const reached = e instanceof TxFailure && (e.kind === "program" || e.kind === "timeout" || e.kind === "expired" || (e.kind === "rpc" && !!e.signature));
      update(id, { step: "failed", error: failureText(e) + partial, failed: reached ? ((e as TxFailure).signature ?? signed) : null });
      return false;
    }
  }, [connection, network, mismatch, chainCheck, publicKey, signTransaction, wallet, queryClient, update, dismiss]);

  return (
    <TxContext.Provider value={run}>
      {children}
      <section className={s.region} aria-label="Transactions" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={s.toast} data-step={t.step}>
            <div className={s.head}>
              <span className={s.marker} aria-hidden="true" />
              <p className={s.title}>{t.title}</p>
              <button type="button" className={s.close} onClick={() => dismiss(t.id)} aria-label="Dismiss">
                <Close size={14} />
              </button>
            </div>
            <p className={s.step}>
              {STEP_TEXT[t.step]}
              {t.count > 1 && t.step !== "confirmed" && t.step !== "failed" && `, transaction ${t.index + 1} of ${t.count}`}
            </p>
            {t.error && <p className={s.error}>{t.error}</p>}
            {(t.signatures.length > 0 || t.failed) && (
              <p className={s.links}>
                {t.signatures.map((sig, i) => {
                  const link = explorerUrl("tx", sig, network, config.data?.rpcUrl);
                  return link ? (
                    <a key={sig} href={link} target="_blank" rel="noopener noreferrer">
                      {t.signatures.length > 1 || t.failed ? `Transaction ${i + 1}` : "View transaction"}
                    </a>
                  ) : null;
                })}
                {t.failed && explorerUrl("tx", t.failed, network, config.data?.rpcUrl) && (
                  <a href={explorerUrl("tx", t.failed, network, config.data?.rpcUrl)!} target="_blank" rel="noopener noreferrer">
                    The transaction that failed
                  </a>
                )}
              </p>
            )}
          </div>
        ))}
      </section>
    </TxContext.Provider>
  );
}

export function useTx(): Run {
  const v = useContext(TxContext);
  if (!v) throw new Error("useTx outside TxProvider");
  return v;
}
