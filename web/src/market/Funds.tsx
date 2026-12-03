// Deposit and withdraw test USDC. Available amounts are read from chain; the SDK builds the transactions. The
// dialog closes when the user submits, and the transaction toast tracks the rest.
import { depositIxs, withdrawIxs } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { createContext, type ReactNode, useContext, useId, useRef, useState } from "react";
import { parseAmount, readAs } from "../lib/amount";
import { inputValue, usdc } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { AmountInput } from "../ui/AmountInput";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { TextButton } from "../ui/TextButton";
import s from "./Funds.module.css";

export type FundsMode = "deposit" | "withdraw";
const FundsContext = createContext<((mode: FundsMode) => void) | null>(null);

export function FundsProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<FundsMode | null>(null);
  return (
    <FundsContext.Provider value={setMode}>
      {children}
      {mode && <FundsDialog mode={mode} onClose={() => setMode(null)} />}
    </FundsContext.Provider>
  );
}

export function useFunds(): (mode: FundsMode) => void {
  const v = useContext(FundsContext);
  if (!v) throw new Error("useFunds outside FundsProvider");
  return v;
}

const TEXT = {
  deposit: {
    title: "Deposit test USDC",
    description: "Moves test USDC from your wallet into your trading account, where it is collateral for your positions.",
    available: "In your wallet",
  },
  withdraw: {
    title: "Withdraw test USDC",
    description: "Moves free collateral back to your wallet. The initial margin of an open position cannot be withdrawn; realized profit can.",
    available: "Withdrawable",
  },
};

function FundsDialog({ mode, onClose }: { mode: FundsMode; onClose: () => void }) {
  const { connection, chain } = useNetwork();
  const { publicKey } = useWallet();
  const portfolioKey = useTradingAccounts(publicKey).data?.portfolio ?? null;
  const snap = useUserSnapshot(publicKey).data;
  const run = useTx();
  const [text, setText] = useState("");
  const ids = { amount: useId(), note: useId() };
  const input = useRef<HTMLInputElement>(null);
  const t = TEXT[mode];

  const portfolio = snap?.portfolio ?? null;
  const available = mode === "deposit" ? snap?.usdc : portfolio?.withdrawable;
  const parsed = text.trim() ? parseAmount(text) : null;
  const amount = parsed?.ok ? parsed.value : null;
  const problem =
    parsed && !parsed.ok ? parsed.reason
    : amount === 0n ? "Enter an amount above zero."
    : amount !== null && available !== undefined && amount > available ? `That is more than the ${mode === "deposit" ? "test USDC in your wallet" : "withdrawable amount"}.`
    : null;
  const ready = amount !== null && amount > 0n && problem === null && portfolio !== null && portfolioKey !== null && connection !== null && chain !== null && publicKey !== null;

  const submit = () => {
    if (!ready) return;
    const key = portfolioKey, owner = publicKey, conn = connection, cfg = chain;
    onClose();
    void run({
      title: `${mode === "deposit" ? "Deposit" : "Withdraw"} ${usdc(amount, "floor")} USDC`,
      build: () => (mode === "deposit" ? depositIxs(cfg, owner, { portfolio: key }, amount) : withdrawIxs(conn, cfg, owner, { portfolio: key }, amount)),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.title} description={t.description} initialFocus={input}>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <AmountInput
          id={ids.amount}
          inputRef={input}
          label="Amount"
          value={text}
          onChange={setText}
          invalid={problem !== null}
          describedBy={ids.note}
          aside={
            available !== undefined && (
              <>
                {t.available} <Num>{usdc(available, "floor")}</Num> USDC
              </>
            )
          }
          suffix={
            <span className={s.suffix}>
              USDC
              {available !== undefined && available > 0n && <TextButton onClick={() => setText(inputValue(available))}>Max</TextButton>}
            </span>
          }
        />
        <p id={ids.note} className={problem ? s.problem : s.note} aria-live="polite">
          {problem ?? (portfolio && amount !== null ? [readAs(parsed), afterText(mode, portfolio.equity, portfolio.withdrawable, amount, portfolio.position !== null)].filter(Boolean).join(". ") : " ")}
        </p>
        <Button type="submit" variant="primary" size="lg" block disabled={!ready}>
          {t.title}
        </Button>
      </form>
    </Dialog>
  );
}

/**
 * A deposit moves capital one to one, so the equity after is exact. A withdrawal is exact only without a position:
 * with one, the withdrawal first settles the position to the mark, and the balances after follow from that.
 */
function afterText(mode: FundsMode, equity: bigint, withdrawable: bigint, amount: bigint, position: boolean): string {
  if (mode === "withdraw" && position) return "Your position is settled to the mark first, so the exact balances after are known only then.";
  return mode === "deposit"
    ? `Equity after the deposit: ${usdc(equity + amount)} USDC.`
    : `Equity after the withdrawal: ${usdc(equity - amount)} USDC; still withdrawable: ${usdc(withdrawable - amount, "floor")} USDC.`;
}
