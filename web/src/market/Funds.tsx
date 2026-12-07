// Deposit and withdraw test USDC. Available amounts are read from chain; the SDK builds the transactions. The
// dialog closes when the user submits, and the transaction toast tracks the rest. Each market has its own trading
// account: the dialog acts on the market of the scope it was opened from (MarketScope), and names it.
import { noteFundsSlot } from "../lib/fundsSlot";
import { depositIxs, withdrawIxs } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { createContext, type ReactNode, useCallback, useContext, useId, useRef, useState } from "react";
import { parseAmount, readAs } from "../lib/amount";
import { inputValue, usdc } from "../lib/format";
import { MarketScope, useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { AmountInput } from "../ui/AmountInput";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import s from "./Funds.module.css";

export type FundsMode = "deposit" | "withdraw";
/** A dialog to open: deposit or withdraw, in this market (a slug; null: the guardian's default market). */
interface FundsRequest { mode: FundsMode; market: string | null }
const FundsContext = createContext<((request: FundsRequest) => void) | null>(null);

export function FundsProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<FundsRequest | null>(null);
  return (
    <FundsContext.Provider value={setRequest}>
      {children}
      {request && (
        <MarketScope market={request.market}>
          <FundsDialog mode={request.mode} onClose={() => setRequest(null)} />
        </MarketScope>
      )}
    </FundsContext.Provider>
  );
}

/** Opens the deposit or withdraw dialog for the market of the caller's scope. */
export function useFunds(): (mode: FundsMode) => void {
  const open = useContext(FundsContext);
  if (!open) throw new Error("useFunds outside FundsProvider");
  const { market } = useNetwork();
  return useCallback((mode: FundsMode) => open({ mode, market }), [open, market]);
}

const TEXT = {
  deposit: {
    title: "Deposit test USDC",
    description: (player: string) => `Moves test USDC from your wallet into your trading account in ${player} as collateral.`,
    available: "In wallet",
  },
  withdraw: {
    title: "Withdraw test USDC",
    description: (player: string) => `Moves collateral above the initial margin from your trading account in ${player} back to your wallet.`,
    available: "Withdrawable",
  },
};

function FundsDialog({ mode, onClose }: { mode: FundsMode; onClose: () => void }) {
  const { connection, chain, config } = useNetwork();
  const { publicKey } = useWallet();
  const portfolioKey = useTradingAccounts(publicKey).data?.portfolio ?? null;
  const snap = useUserSnapshot(publicKey).data;
  const run = useTx();
  const [text, setText] = useState("");
  const ids = { amount: useId() };
  const input = useRef<HTMLInputElement>(null);
  const t = TEXT[mode];

  const portfolio = snap?.portfolio ?? null;
  const available = mode === "deposit" ? snap?.usdc : portfolio?.withdrawable;
  const parsed = text.trim() ? parseAmount(text) : null;
  const amount = parsed?.ok ? parsed.value : null;
  const problem =
    parsed && !parsed.ok ? parsed.reason
    : amount === 0n ? "Enter an amount above zero."
    : amount !== null && available !== undefined && amount > available ? (mode === "deposit" ? "More than your wallet balance" : "More than you can withdraw")
    : null;
  const ready = amount !== null && amount > 0n && problem === null && portfolio !== null && portfolioKey !== null && connection !== null && chain !== null && publicKey !== null;

  const submit = () => {
    if (!ready) return;
    const key = portfolioKey, owner = publicKey, conn = connection, cfg = chain;
    onClose();
    void run({
      title: `${mode === "deposit" ? "Deposit" : "Withdraw"} ${usdc(amount, "floor")} USDC`,
      build: () => (mode === "deposit" ? depositIxs(cfg, owner, { portfolio: key }, amount) : withdrawIxs(conn, cfg, owner, { portfolio: key }, amount)),
      onConfirmed: (slot) => noteFundsSlot(owner.toBase58(), cfg.market.toBase58(), slot),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.title} description={config.data ? t.description(config.data.market.player.name) : undefined} initialFocus={input}>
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
          size="lg"
          value={text}
          onChange={setText}
          error={problem}
          note={portfolio && amount !== null ? [readAs(parsed), afterText(mode, portfolio.equity, portfolio.withdrawable, amount, portfolio.position !== null)].filter(Boolean).join(". ") : undefined}
          live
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
              {available !== undefined && available > 0n && (
                <Button size="sm" onClick={() => setText(inputValue(available))}>
                  Max
                </Button>
              )}
            </span>
          }
        />
        <Button type="submit" variant="primary" size="lg" block disabled={!ready}>
          {t.title}
        </Button>
      </form>
    </Dialog>
  );
}

/**
 * A deposit moves capital one to one, so the equity after is exact. A withdrawal is exact only without a position:
 * with one, the withdrawal first settles the position to the mark, and the balances after follow from that. Each
 * message fits the field's one reserved line.
 */
function afterText(mode: FundsMode, equity: bigint, withdrawable: bigint, amount: bigint, position: boolean): string {
  if (mode === "withdraw" && position) return "Balances after are known once your position settles to the mark.";
  return mode === "deposit"
    ? `Equity after: ${usdc(equity + amount)} USDC.`
    : `Equity after: ${usdc(equity - amount)} USDC. Withdrawable after: ${usdc(withdrawable - amount, "floor")} USDC.`;
}
