// The test wallet's approval prompt for "Ask before signing". Each signature waits here for Approve or Decline,
// as a browser wallet's own prompt would. The action leads, decoded from the transaction's own instructions; the
// network fee comes from the RPC node. Decline, Esc and the close button all decline; nothing is signed or sent then.
import { ASSOCIATED_TOKEN_PROGRAM_ID, type ChainConfig, TOKEN_PROGRAM_ID } from "@ballmark/sdk";
import { ComputeBudgetProgram, SystemProgram, type Transaction, type VersionedMessage, type VersionedTransaction } from "@solana/web3.js";
import { isVersionedTransaction } from "@solana/wallet-adapter-base";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { shortAddress, solExact } from "../lib/format";
import { networkLabel } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { describeTransaction } from "./describeTx";
import type { TestWalletAdapter } from "./TestWalletAdapter";
import s from "./SigningPrompt.module.css";

type Tx = Transaction | VersionedTransaction;
interface Request { id: number; tx: Tx; answer: (approve: boolean) => void }

let nextId = 0;

export function SigningPrompt({ wallet }: { wallet: TestWalletAdapter }) {
  const [queue, setQueue] = useState<Request[]>([]);

  useEffect(() => {
    const open = new Set<Request>();
    wallet.approver = (tx) =>
      new Promise<boolean>((resolve) => {
        const request: Request = {
          id: nextId++,
          tx,
          answer: (approve) => {
            if (!open.delete(request)) return;
            setQueue((q) => q.filter((r) => r !== request));
            resolve(approve);
          },
        };
        open.add(request);
        setQueue((q) => [...q, request]);
      });
    return () => {
      wallet.approver = null;
      for (const r of open) r.answer(false);
    };
  }, [wallet]);

  const current = queue[0] ?? null;
  // The last request stays on screen while the dialog closes.
  const [shown, setShown] = useState<Request | null>(null);
  if (current && current !== shown) setShown(current);
  const decline = useRef<HTMLButtonElement>(null);
  const { chain } = useNetwork();
  const message = useMemo(() => (shown ? messageOf(shown.tx) : null), [shown]);
  // The action comes from the transaction's own instructions, not from what the app says it is.
  const action = useMemo(() => (message && chain ? describeTransaction(message, chain) : null), [message, chain]);

  return (
    <Dialog
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) current?.answer(false);
      }}
      title={action?.title ?? "Approve this transaction?"}
      description="The app asks to sign with the test account in this browser. If you approve, the app sends the transaction. If you decline, nothing is sent."
      initialFocus={decline}
    >
      {shown && <Summary key={shown.id} message={message} rows={action?.rows ?? []} signer={wallet.publicKey?.toBase58() ?? null} />}
      <div className={s.actions}>
        <Button ref={decline} variant="secondary" onClick={() => current?.answer(false)}>
          Decline
        </Button>
        <Button variant="primary" onClick={() => current?.answer(true)}>
          {action?.button ?? "Approve"}
        </Button>
      </div>
    </Dialog>
  );
}

function Summary({ message, rows, signer }: { message: VersionedMessage | null; rows: { label: string; value: string }[]; signer: string | null }) {
  const { chain, network } = useNetwork();
  const calls = useMemo(() => (message ? programCalls(message, chain) : null), [message, chain]);
  const fee = useNetworkFee(message);
  const payer = message?.staticAccountKeys[0]?.toBase58() ?? null;

  return (
    <div className={s.summary}>
      <dl className={s.rows}>
        {rows.map((r) => (
          <Row key={r.label} label={r.label} value={r.value} />
        ))}
        <Row label="Requested by" value={window.location.host} />
        <Row label="Network" value={network?.kind === "test" ? networkLabel[network.name] : "Unknown"} />
        <Row label="Fee payer" value={payer === null ? "Unknown" : payer === signer ? "This wallet" : shortAddress(payer)} />
        <Row
          label="Network fee"
          value={
            fee === "pending" ? (
              "Checking"
            ) : fee === null ? (
              "Could not be read"
            ) : (
              <>
                <Num>{solExact(fee)}</Num> SOL
              </>
            )
          }
        />
      </dl>
      <details className={s.details}>
        <summary>Technical details</summary>
        <h3 className={s.heading}>Programs it calls</h3>
        {calls ? (
          <ul className={s.rows}>
            {calls.map((c) => (
              <li key={c.id} className={s.row}>
                <span>
                  {c.name} <span className={s.id} title={c.id}>{shortAddress(c.id)}</span>
                </span>
                <span className={s.count}>
                  <Num>{String(c.count)}</Num> {c.count === 1 ? "instruction" : "instructions"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.note}>This transaction could not be read.</p>
        )}
      </details>
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className={s.row}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The fee the network charges for this message, in lamports; null when it cannot be read. */
function useNetworkFee(message: VersionedMessage | null): bigint | null | "pending" {
  const { connection } = useNetwork();
  const [fee, setFee] = useState<bigint | null | "pending">("pending");
  useEffect(() => {
    if (!connection || !message) {
      setFee(null);
      return;
    }
    let live = true;
    connection.getFeeForMessage(message, "confirmed").then(
      (r) => live && setFee(r.value === null ? null : BigInt(r.value)),
      () => live && setFee(null),
    );
    return () => {
      live = false;
    };
  }, [connection, message]);
  return fee;
}

function messageOf(tx: Tx): VersionedMessage | null {
  if (isVersionedTransaction(tx)) return tx.message;
  try {
    return tx.compileMessage();
  } catch {
    return null;
  }
}

function programCalls(m: VersionedMessage, chain: ChainConfig | null): { id: string; name: string; count: number }[] {
  const names = new Map<string, string>([
    [SystemProgram.programId.toBase58(), "System"],
    [TOKEN_PROGRAM_ID.toBase58(), "Token"],
    [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), "Associated token account"],
    [ComputeBudgetProgram.programId.toBase58(), "Compute budget"],
  ]);
  if (chain) {
    names.set(chain.percolator.toBase58(), "Ballmark core");
    names.set(chain.limitMatcher.toBase58(), "Ballmark order books");
  }
  const counts = new Map<string, number>();
  for (const ix of m.compiledInstructions) {
    const id = m.staticAccountKeys[ix.programIdIndex]?.toBase58() ?? "unknown";
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([id, count]) => ({ id, name: names.get(id) ?? shortAddress(id), count }));
}
