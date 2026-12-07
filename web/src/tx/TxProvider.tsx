// Transactions the user signs, and short notices. Each transaction runs through the SDK's sendAndConfirm (simulate,
// sign, send, confirm by polling) and shows its progress in a toast: what happens now, a four-step progress line, and
// the result with its explorer link or the failure with what to do. After a confirmation the affected reads are fetched
// again from chain; nothing is applied optimistically. DESIGN.md section 8.
import { describeFailure, sendAndConfirm, TxFailure, type TxStatus, type WalletSigner } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import type { TransactionInstruction } from "@solana/web3.js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { explorerUrl } from "../lib/network";
import { CONFIG_MISMATCH, useNetwork } from "../network/NetworkProvider";
import { Check, Close, Warning } from "../ui/icons";
import { useSwipeToDismiss } from "./swipe";
import s from "./Toasts.module.css";

export interface TxJob {
  /** What the user does, in the words of the button that started it: "Deposit 1,000.00 USDC". */
  title: string;
  /** Number of transactions, sent one after another. Default 1. */
  count?: number;
  /** Instructions of transaction `i`, built just before it is sent, from the current chain state. */
  build: (i: number) => Promise<TransactionInstruction[]> | TransactionInstruction[];
  /** Called with the slot at which transaction `i` confirmed. */
  onConfirmed?: (slot: number, i: number) => void;
}

export interface Notice {
  title: string;
  body?: ReactNode;
  tone?: "positive" | "negative";
  links?: { href: string; label: string }[];
}

type Step = "preparing" | TxStatus | "failed" | "expired";
/** `failed` is the signature of a transaction that was signed but did not confirm; it may have run on chain. */
interface TxToast { kind: "tx"; id: number; title: string; step: Step; index: number; count: number; signatures: string[]; failed: string | null; error: string | null; leaving?: boolean }
interface NoticeToast extends Notice { kind: "notice"; id: number; leaving?: boolean }
type Toast = TxToast | NoticeToast;

const STEP_TEXT: Record<Step, string> = {
  preparing: "Preparing", simulating: "Checking the transaction", signing: "Waiting for your signature", sending: "Sending", confirming: "Confirming",
  confirmed: "Confirmed", failed: "Failed", expired: "Expired",
};
/** Position of each step on the four-segment progress line. */
const STEP_PROGRESS: Record<Step, number> = { preparing: 0, simulating: 1, signing: 2, sending: 3, confirming: 4, confirmed: 4, failed: 4, expired: 4 };
const DONE: Step[] = ["confirmed", "failed", "expired"];
const DISMISS_MS = 6_000;
/** The exit transition (--dur-3); the toast unmounts after it. It takes no input meanwhile. */
const EXIT_MS = 200;
const MAX_TOASTS = 3;

/** Runs a job and resolves true when every transaction is confirmed. */
type Run = (job: TxJob) => Promise<boolean>;
/** What a job is checked against before anything is signed: the market of the caller's scope (MarketScope). */
type TxScope = Pick<ReturnType<typeof useNetwork>, "connection" | "network" | "mismatch" | "chainCheck">;
const TxContext = createContext<{ run: (job: TxJob, scope: TxScope) => Promise<boolean>; notify: (n: Notice) => void } | null>(null);

function failureText(e: unknown): string {
  if (e instanceof TxFailure) return describeFailure(e);
  return `The transaction was not sent. ${e instanceof Error ? e.message : String(e)}`;
}

export function TxProvider({ children }: { children: ReactNode }) {
  const { network, config } = useNetwork();
  const { publicKey, signTransaction, wallet } = useWallet();
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const update = useCallback((id: number, patch: Partial<TxToast>) => setToasts((all) => all.map((t) => (t.id === id && t.kind === "tx" ? { ...t, ...patch } : t))), []);
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), EXIT_MS);
  }, []);
  // At most three toasts: the oldest finished one leaves first; running transactions always stay.
  const add = useCallback((t: Toast) => setToasts((all) => {
    const next = [...all, t];
    while (next.length > MAX_TOASTS) {
      const i = next.findIndex((x) => x.kind === "notice" || DONE.includes(x.step));
      if (i < 0 || i === next.length - 1) break;
      next.splice(i, 1);
    }
    return next;
  }), []);

  const notify = useCallback((n: Notice) => add({ ...n, kind: "notice", id: nextId.current++ }), [add]);

  const run = useCallback(async (job: TxJob, { connection, network, mismatch, chainCheck }: TxScope) => {
    const id = nextId.current++, count = job.count ?? 1;
    add({ kind: "tx", id, title: job.title, step: "preparing", index: 0, count, signatures: [], failed: null, error: null });
    const signatures: string[] = [];
    // The signature of the transaction in flight, known once the wallet signed it.
    let signed: string | null = null;
    try {
      // Ballmark is a test-network prototype: nothing is signed until the RPC endpoint's genesis hash identifies a
      // test network. A failed or pending check fails closed.
      if (network?.kind !== "test") throw new Error("The network is not identified as a test network.");
      if (mismatch) throw new Error(mismatch);
      // The configuration's accounts must match the chain (verifyChainConfig) before anything is built or signed.
      if (!chainCheck?.ok) throw new Error(chainCheck ? `${CONFIG_MISMATCH}.` : "The deployment has not been checked against the chain yet. Try again in a moment.");
      if (!connection || !publicKey) throw new Error("Sign in first.");
      if (!signTransaction) throw new Error("This wallet cannot sign transactions.");
      if (wallet && !wallet.adapter.supportedTransactionVersions?.has(0)) throw new Error("This wallet cannot sign version 0 transactions, which Ballmark uses. Use another wallet.");
      const signer: WalletSigner = { publicKey, signTransaction };
      for (let i = 0; i < count; i++) {
        update(id, { index: i, step: "preparing" });
        const ixs = await job.build(i);
        // An empty transaction would still be signed and pay the network fee.
        if (ixs.length === 0) throw new Error("There is nothing to send.");
        signed = null;
        const { signature, slot } = await sendAndConfirm(connection, signer, ixs, { onStatus: (step) => update(id, { step }), onSignature: (sig) => (signed = sig) });
        signatures.push(signature);
        job.onConfirmed?.(slot, i);
        update(id, { signatures: [...signatures] });
        // Re-read what changed. The next transaction does not wait for it: it is built from its own fresh reads.
        for (const k of ["snapshot", "tradingAccounts", "book", "state", "preview", "closePreview", "activity"]) void queryClient.invalidateQueries({ queryKey: [k] });
      }
      update(id, { step: "confirmed" });
      return true;
    } catch (e) {
      const partial = signatures.length ? ` ${signatures.length} of ${count} transactions confirmed before this one.` : "";
      // Link the failed transaction only when it may have reached the chain: a refusal or a failed simulation sent nothing.
      const reached = e instanceof TxFailure && (e.kind === "program" || e.kind === "timeout" || e.kind === "expired" || (e.kind === "rpc" && !!e.signature));
      update(id, { step: e instanceof TxFailure && e.kind === "expired" ? "expired" : "failed", error: failureText(e) + partial, failed: reached ? ((e as TxFailure).signature ?? signed) : null });
      return false;
    }
  }, [publicKey, signTransaction, wallet, queryClient, update, add]);

  const value = useMemo(() => ({ run, notify }), [run, notify]);
  const link = (sig: string) => explorerUrl("tx", sig, network, config.data?.rpcUrl);

  return (
    <TxContext.Provider value={value}>
      {children}
      <section className={s.region} aria-label="Notifications" aria-live="polite">
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={() => dismiss(t.id)} link={link} />
        ))}
      </section>
    </TxContext.Provider>
  );
}

/**
 * One toast. A finished success leaves after six seconds, paused while the pointer or focus is on it. The close button
 * dismisses it, and on a touch screen so does a sideways swipe.
 */
function ToastView({ toast: t, onDismiss, link }: { toast: Toast; onDismiss: () => void; link: (sig: string) => string | null }) {
  const [held, setHeld] = useState(false);
  const autoDismiss = t.kind === "notice" ? t.tone !== "negative" : t.step === "confirmed";
  useEffect(() => {
    if (!autoDismiss || held) return;
    const timer = setTimeout(onDismiss, DISMISS_MS);
    return () => clearTimeout(timer);
  }, [autoDismiss, held, onDismiss]);
  const swipe = useSwipeToDismiss(onDismiss);
  const hold = { onPointerEnter: () => setHeld(true), onPointerLeave: () => setHeld(false), onFocus: () => setHeld(true), onBlur: () => setHeld(false) };
  const frame = { ...hold, ...swipe.handlers, style: swipe.style, "data-swiping": swipe.swiping || undefined, "data-leaving": t.leaving || undefined };

  if (t.kind === "notice")
    return (
      <div className={s.toast} data-tone={t.tone} role={t.tone === "negative" ? "alert" : undefined} {...frame}>
        <div className={s.head}>
          <span className={s.icon} aria-hidden="true">{t.tone === "negative" ? <Warning /> : <Check />}</span>
          <p className={s.title}>{t.title}</p>
          <button type="button" className={s.close} onClick={onDismiss} aria-label="Dismiss">
            <Close />
          </button>
        </div>
        {t.body && <p className={s.body}>{t.body}</p>}
        {t.links && t.links.length > 0 && (
          <p className={s.links}>
            {t.links.map((l) => (
              <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">
                {l.label}
              </a>
            ))}
          </p>
        )}
      </div>
    );

  const done = DONE.includes(t.step);
  const bad = t.step === "failed" || t.step === "expired";
  return (
    <div className={s.toast} data-step={t.step} data-tone={t.step === "confirmed" ? "positive" : bad ? "negative" : undefined} role={bad ? "alert" : undefined} {...frame}>
      <div className={s.head}>
        <span className={s.icon} aria-hidden="true">{t.step === "confirmed" ? <Check /> : bad ? <Warning /> : <span className={s.spinner} />}</span>
        <p className={s.title}>{t.title}</p>
        <button type="button" className={s.close} onClick={onDismiss} aria-label="Dismiss">
          <Close />
        </button>
      </div>
      <p className={s.step}>
        {STEP_TEXT[t.step]}
        {t.count > 1 && !done && `, transaction ${t.index + 1} of ${t.count}`}
      </p>
      {t.error && <p className={s.body}>{t.error}</p>}
      {(t.signatures.length > 0 || t.failed) && (
        <p className={s.links}>
          {t.signatures.map((sig, i) => {
            const href = link(sig);
            return href ? (
              <a key={sig} href={href} target="_blank" rel="noopener noreferrer">
                {t.signatures.length > 1 || t.failed ? `Transaction ${i + 1}` : "View transaction"}
              </a>
            ) : null;
          })}
          {t.failed && link(t.failed) && (
            <a href={link(t.failed)!} target="_blank" rel="noopener noreferrer">
              The transaction that failed
            </a>
          )}
        </p>
      )}
      <div className={s.progress} aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} data-on={STEP_PROGRESS[t.step] >= n} />
        ))}
      </div>
    </div>
  );
}

/** Runs transactions in the market of the caller's scope: the selected market, or the market of a MarketScope. */
export function useTx(): Run {
  const v = useContext(TxContext);
  if (!v) throw new Error("useTx outside TxProvider");
  const { connection, network, mismatch, chainCheck } = useNetwork();
  const run = v.run;
  return useCallback((job: TxJob) => run(job, { connection, network, mismatch, chainCheck }), [run, connection, network, mismatch, chainCheck]);
}

export function useNotify(): (n: Notice) => void {
  const v = useContext(TxContext);
  if (!v) throw new Error("useNotify outside TxProvider");
  return v.notify;
}
