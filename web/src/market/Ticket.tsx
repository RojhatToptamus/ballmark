// Trade ticket: Market or Limit, Long or Short, one amount. Every disabled action says why next to it.
import { useWallet } from "@solana/wallet-adapter-react";
import { useId, useState } from "react";
import { useShowDisclosure } from "../disclosure/RiskDisclosure";
import { parseAmount } from "../lib/amount";
import { fixed, price, units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useMarketState, useTradingAccounts } from "../network/queries";
import { Button } from "../ui/Button";
import { Segmented } from "../ui/Segmented";
import { useWalletUi } from "../wallet/WalletProvider";
import s from "./Ticket.module.css";

export type TicketSide = "long" | "short";
type Kind = "market" | "limit";
type Unit = "usdc" | "units";

const E6 = 1_000_000n;

interface TicketProps {
  side: TicketSide;
  onSideChange: (side: TicketSide) => void;
  /** Inside the mobile sheet: no surface of its own. */
  bare?: boolean;
}

export function Ticket({ side, onSideChange, bare = false }: TicketProps) {
  const { config } = useNetwork();
  const state = useMarketState();
  const { publicKey } = useWallet();
  const { openConnect } = useWalletUi();
  const accounts = useTradingAccounts(publicKey);
  const showDisclosure = useShowDisclosure();
  const [kind, setKind] = useState<Kind>("market");
  const [unit, setUnit] = useState<Unit>("usdc");
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState("");
  const ids = { amount: useId(), limit: useId(), reason: useId(), derived: useId() };

  const st = state.data;
  const params = config.data?.market.params;
  const status = st && params ? marketStatus(st, params) : null;
  const mark = st ? BigInt(st.markPrice) : null;

  const amountParsed = amount.trim() ? parseAmount(amount) : null;
  const limitParsed = kind === "limit" && limit.trim() ? parseAmount(limit) : null;
  const priceForSize = kind === "limit" ? (limitParsed?.ok ? limitParsed.value : null) : mark;
  const qty = amountParsed?.ok && priceForSize ? (unit === "units" ? amountParsed.value : (amountParsed.value * E6) / priceForSize) : null;
  const notional = amountParsed?.ok && priceForSize ? (unit === "usdc" ? amountParsed.value : (amountParsed.value * priceForSize) / E6) : null;

  const switchKind = (next: Kind) => {
    setKind(next);
    if (next === "limit" && !limit && mark) setLimit(fixed(mark, 6).replace(/,/g, ""));
  };

  const reason = (() => {
    if (!status) return state.isError ? "Market data unavailable" : "Loading market data";
    if (kind === "market" && status.openBlocked) return status.openBlocked;
    if (kind === "limit" && !status.ordersAllowed) return status.openBlocked;
    if (!publicKey) return null;
    if (accounts.isError) return "Trading account lookup unavailable";
    if (accounts.isPending) return "Looking up your trading account";
    if (!accounts.data.portfolio) return "Create a trading account first";
    if (kind === "limit" && !limitParsed) return "Enter a limit price";
    if (kind === "limit" && limitParsed && !limitParsed.ok) return limitParsed.reason;
    if (!amountParsed) return "Enter an amount";
    if (!amountParsed.ok) return amountParsed.reason;
    if (amountParsed.value === 0n) return "Enter an amount above zero";
    return "Trading from this page is not enabled in this build yet";
  })();

  const sideWord = side === "long" ? "Long" : "Short";
  const submitLabel = kind === "limit" ? `Place ${side} order` : qty ? `${sideWord} ${units(qty, "floor")} units` : sideWord;
  const inputError = amountParsed && !amountParsed.ok ? amountParsed.reason : null;

  return (
    <div className={bare ? s.bare : s.ticket}>
      <Segmented<Kind>
        variant="text"
        label="Order type"
        value={kind}
        onChange={switchKind}
        className={s.kinds}
        options={[
          { value: "market", label: "Market" },
          { value: "limit", label: "Limit" },
        ]}
      />

      <Segmented<TicketSide>
        label="Side"
        value={side}
        onChange={onSideChange}
        block
        options={[
          { value: "long", label: "Long", tone: "long" },
          { value: "short", label: "Short", tone: "short" },
        ]}
      />

      {kind === "limit" && (
        <div className={s.field}>
          <label htmlFor={ids.limit} className={s.label}>
            Limit price
          </label>
          <div className={s.inputWrap}>
            <input
              id={ids.limit}
              className={s.priceInput}
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              aria-invalid={limitParsed !== null && !limitParsed.ok}
            />
            <span className={s.suffix}>€m</span>
          </div>
          {st && (
            <p className={s.hint}>
              Fills only within the trade band, {price(BigInt(st.band.low), 4)} to {price(BigInt(st.band.high), 4)}.
            </p>
          )}
        </div>
      )}

      <div className={s.field}>
        <label htmlFor={ids.amount} className={s.label}>
          Amount
        </label>
        <div className={s.inputWrap}>
          <input
            id={ids.amount}
            className={s.amountInput}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={inputError !== null}
            aria-describedby={`${ids.derived} ${ids.reason}`}
          />
          <Segmented<Unit>
            size="sm"
            label="Amount unit"
            value={unit}
            onChange={setUnit}
            className={s.unit}
            options={[
              { value: "usdc", label: "USDC" },
              { value: "units", label: "Units" },
            ]}
          />
        </div>
        <p id={ids.derived} className={s.hint}>
          {qty !== null && notional !== null
            ? unit === "usdc"
              ? `${units(qty, "floor")} units at ${kind === "limit" ? "your limit" : "the mark"}`
              : `${usdc(notional)} USDC at ${kind === "limit" ? "your limit" : "the mark"}`
            : " "}
        </p>
      </div>

      <div className={s.chips} role="group" aria-label="Share of the amount you can open">
        {["25%", "50%", "75%", "Max"].map((p) => (
          <button key={p} type="button" className={s.chip} disabled aria-describedby={ids.reason}>
            {p}
          </button>
        ))}
      </div>

      {publicKey ? (
        <Button variant={side} size="lg" block disabled={reason !== null} aria-describedby={ids.reason}>
          {submitLabel}
        </Button>
      ) : (
        <Button variant="primary" size="lg" block onClick={openConnect}>
          Connect wallet to trade
        </Button>
      )}
      <p id={ids.reason} className={s.reason} aria-live="polite">
        {reason ?? " "}
      </p>
      <p className={s.footnote}>
        1x only: you put up the full value of the position.{" "}
        <button type="button" className={s.link} onClick={showDisclosure}>
          Risk disclosure
        </button>
      </p>
    </div>
  );
}
