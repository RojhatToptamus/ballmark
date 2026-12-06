// Trade ticket: Market or Limit, Long or Short, one amount. A market order is simulated against the chain before the
// wallet signs (SDK previewTake): fills, average price, fees, margin and withdrawable after come from that simulation.
// Until the wallet has a funded trading account, the main button is the next setup step. Every disabled action says
// why next to it.
import {
  createTradingAccountIxs, describeFailure as describeTxFailure, E6, freeOrderSlot, ORDER_FLAG, orderFromWire, placeOrderIxs, readUserSnapshot,
  planTake, previewTake, takeIxs, type TakeRequest, type TradePreview,
} from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { useRiskAcknowledgement, useShowDisclosure } from "../disclosure/RiskDisclosure";
import { useDebounced } from "../hooks/useDebounced";
import { parseAmount, readAs } from "../lib/amount";
import { priceMillions, inputValue, percentBps, sol, units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useBook, useLiveMarketState, useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { AmountInput } from "../ui/AmountInput";
import { Button, type ButtonVariant } from "../ui/Button";
import { Num } from "../ui/Num";
import { Segmented } from "../ui/Segmented";
import { TextButton } from "../ui/TextButton";
import { Term } from "../ui/Tip";
import { useWalletUi } from "../wallet/walletUi";
import { useFaucet } from "./faucet";
import { useFunds } from "./Funds";
import { FEE_RESERVE_LAMPORTS, SETUP_STEPS, useSetup } from "./setup";
import { reserveSlot, type Slot } from "./orderSlots";
import { listText, previewChanges } from "./previewChanges";
import { PreviewRow as Row, TradePreviewRows as PreviewRows } from "./TradePreview";
import s from "./Ticket.module.css";

export type TicketSide = "long" | "short";
type Kind = "market" | "limit";
type Unit = "usdc" | "units";

/** Quantities derived from a USDC amount are whole multiples of 0.01 units. */
const UNIT_STEP = 10_000n;

/** The message under the amount when its new exposure needs more than the free collateral. */
const OVER_BALANCE = "More than your balance";

interface TicketProps {
  side: TicketSide;
  onSideChange: (side: TicketSide) => void;
  /** Inside the mobile sheet: no surface of its own. */
  bare?: boolean;
  /** Called when a transaction starts, so a sheet around the ticket can close and the toast is announced. */
  onSubmit?: () => void;
}

interface Action {
  label: string;
  variant: ButtonVariant;
  onClick?: () => void;
  /** Why the action is disabled; null when it can be used. */
  reason: string | null;
  /** The reason is the button's label, not a line under it (a missing input: "Enter an amount"). */
  inLabel?: boolean;
  /** The reason is the message under a field (an invalid amount or price), so the line under the button repeats it
      only for screen readers. */
  inField?: boolean;
  note?: string;
}

export function Ticket({ side, onSideChange, bare = false, onSubmit }: TicketProps) {
  const { connection, chain, config } = useNetwork();
  const { query: state, data: st } = useLiveMarketState();
  const book = useBook();
  const { publicKey } = useWallet();
  const { openConnect } = useWalletUi();
  const accounts = useTradingAccounts(publicKey);
  const snapshot = useUserSnapshot(publicKey);
  const run = useTx();
  const acknowledge = useRiskAcknowledgement();
  const openFunds = useFunds();
  const showDisclosure = useShowDisclosure();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>("market");
  // Before the opening only limit orders are possible, so the ticket opens on Limit.
  const preOpening = st?.phase === "PRE_OPENING";
  useEffect(() => {
    if (preOpening) setKind("limit");
  }, [preOpening]);
  const [unit, setUnit] = useState<Unit>("usdc");
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const ids = { amount: useId(), limit: useId(), reason: useId() };

  const params = config.data?.market.params;
  const status = st && params ? marketStatus(st, params) : null;
  const snap = snapshot.data;
  const mk = snap?.market;
  const mark = mk?.markPrice ?? (st ? BigInt(st.markPrice) : null);
  const keys = accounts.data;
  const portfolio = snap?.portfolio ?? null;
  const position = portfolio?.position ?? null;
  const takerSide = side === "long" ? "buy" : "sell";
  const sideWord = side === "long" ? "Long" : "Short";
  const reducing = position !== null && position.side !== side;

  const amountParsed = amount.trim() ? parseAmount(amount) : null;
  const limitParsed = kind === "limit" && limit.trim() ? parseAmount(limit) : null;
  const limitPrice = limitParsed?.ok && limitParsed.value > 0n ? limitParsed.value : null;
  const sizePrice = kind === "limit" ? limitPrice : mark;
  // A USDC amount becomes a quantity at the mark (or the limit), rounded down to 0.01 units, so its value never
  // exceeds the amount typed and every place shows the same quantity.
  const qty = amountParsed?.ok && sizePrice ? (unit === "units" ? amountParsed.value : (((amountParsed.value * E6) / sizePrice) / UNIT_STEP) * UNIT_STEP) : null;

  const orders = useMemo(() => (book.data ? book.data.orders.map(orderFromWire) : []), [book.data]);
  const ordersKey = useMemo(() => book.data?.orders.map((o) => `${o.book}:${o.index}:${o.price}:${o.qty}`).join("|") ?? "", [book.data]);

  // An amount whose new exposure costs more than the free collateral: initial margin and the trade fee at the price.
  // Slippage and the price-impact fee only add to that cost, so above this line the amount is certainly too large.
  // A closing part needs no margin; what opens past the position can use the whole equity once the position is closed.
  // This is the ticket's own check, so the message shows at once. The chain enforces margin when the order executes.
  const overBalance = useMemo(() => {
    if (!portfolio || !mk || qty === null || !sizePrice) return false;
    const opening = reducing && position ? (qty > position.closeQty ? qty - position.closeQty : 0n) : qty;
    if (opening === 0n) return false;
    const free = reducing ? portfolio.equity : portfolio.equity > portfolio.initialMargin ? portfolio.equity - portfolio.initialMargin : 0n;
    return (((opening * sizePrice) / E6) * (mk.params.imBps + mk.params.tradeFeeBps)) / 10_000n > free;
  }, [portfolio, mk, qty, sizePrice, reducing, position]);

  // ---- market preview: simulated on chain once the amount has settled
  const canPreview = kind === "market" && qty !== null && qty > 0n && !overBalance && !!keys?.portfolio && !!keys.book && !!status && (!status.openBlocked || reducing);
  const previewQty = useDebounced(canPreview ? qty : null, 400);
  // A take that only reduces the position is a closing request: REDUCE_ONLY orders become eligible, and the SDK plans
  // each fill as the core executes it, so a full close after auto-deleveraging ends at exactly zero.
  const request = (q: bigint): TakeRequest => ({ side: takerSide, qty: q, excludeOwner: publicKey!, ...(reducing && position && q <= position.closeQty ? { reduce: true } : {}) });
  // The preview depends on the book, the mark and the account: a deposit, a withdrawal or a fill changes it.
  const accountKey = snap?.portfolio ? `${snap.portfolio.capital}:${snap.portfolio.lockedMm}:${position?.side ?? "flat"}:${position?.qty ?? 0n}` : null;
  const previewKey = ["preview", publicKey?.toBase58(), takerSide, previewQty?.toString() ?? null, ordersKey, mark?.toString() ?? null, accountKey];
  const preview = useQuery<TradePreview>({
    queryKey: previewKey,
    queryFn: () => previewTake(connection!, chain!, publicKey!, { portfolio: keys!.portfolio! }, request(previewQty!), orders),
    enabled: canPreview && previewQty !== null && previewQty === qty && connection !== null && chain !== null && publicKey !== null,
    staleTime: Infinity,
    gcTime: 30_000,
  });

  // ---- account setup (setup.ts): until the account holds collateral, the main button is the next step
  const setup = useSetup();
  const faucet = useFaucet(publicKey);
  const faucetInfo = config.data?.faucet;
  const needsAccount = publicKey !== null && !!keys && (!keys.portfolio || !keys.book);
  const needsDeposit = portfolio !== null && portfolio.equity === 0n && position === null;

  // ---- the largest amount the chips offer: the position to close, or what free collateral opens at the worst
  // price in the band, limited by the resting orders that can fill a market order now
  const maxQty = useMemo(() => {
    if (!portfolio || !mk || !mark) return null;
    if (reducing && position) return position.closeQty;
    const p = kind === "limit" ? limitPrice : mark;
    if (!p) return null;
    const free = portfolio.equity > portfolio.initialMargin ? portfolio.equity - portfolio.initialMargin : 0n;
    // Per unit: initial margin and trade fee at the price, the worst spread in the band, and the price-impact fee.
    // That fee is impactBps × OI × mark × growth of |premium|, and the premium grows by at most the spread's share of
    // the mark times qty/OI, so per unit it is at most impactFeeBps of the spread.
    const slippage = kind === "market" ? (takerSide === "buy" ? mk.band.high - mark : mark - mk.band.low) : 0n;
    const impact = (slippage * mk.params.impactFeeBps) / 10_000n;
    let q = (free * E6) / ((p * (mk.params.imBps + mk.params.tradeFeeBps)) / 10_000n + slippage + impact);
    if (kind === "market" && publicKey) {
      const depth = planTake(orders, { side: takerSide, qty: 10n ** 18n, excludeOwner: publicKey }, { markPrice: mark, band: mk.band }).filledQty;
      if (depth < q) q = depth;
    }
    return q;
  }, [portfolio, mk, mark, reducing, position, kind, limitPrice, takerSide, publicKey, orders]);

  const setShare = (percent: bigint) => {
    if (maxQty === null || !sizePrice) return;
    const q = (maxQty * percent) / 100n;
    // Closing all of a position uses its exact close quantity in units, so no dust stays open.
    if (reducing && percent === 100n) {
      setUnit("units");
      setAmount(inputValue(q));
      return;
    }
    setAmount(unit === "units" ? inputValue(q) : inputValue((q * sizePrice) / E6, 2));
  };
  const changeUnit = (next: Unit) => {
    if (amountParsed?.ok && sizePrice) setAmount(next === "units" ? inputValue((amountParsed.value * E6) / sizePrice) : inputValue((amountParsed.value * sizePrice) / E6, 2));
    setUnit(next);
  };
  const switchKind = (next: Kind) => {
    setKind(next);
    setNotice(null);
    // Before the opening the mark is a placeholder nobody traded, so it does not pre-fill the limit price.
    if (next === "limit" && !limit && mark && status?.phase !== "PRE_OPENING") setLimit(inputValue(mark));
  };

  // ---- actions
  const createAccount = async () => {
    if (!connection || !chain || !publicKey || busy) return;
    setBusy(true);
    onSubmit?.();
    try {
      await run({
        title: "Create trading account",
        build: async () => {
          const { ixs } = await createTradingAccountIxs(connection, chain, publicKey);
          if (ixs.length === 0) throw new Error("Your trading account already exists.");
          return ixs;
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const submitMarket = async () => {
    const shown = preview.data;
    if (!connection || !chain || !publicKey || !keys?.portfolio || !shown || previewQty === null) return;
    if (!(await acknowledge(publicKey.toBase58()))) return;
    setBusy(true);
    setNotice(null);
    try {
      // Plan again on the current book: what the wallet signs must be what the preview showed.
      const fresh = await previewTake(connection, chain, publicKey, { portfolio: keys.portfolio }, request(previewQty), orders);
      const changed = previewChanges(shown, fresh);
      if (changed.length) {
        queryClient.setQueryData(previewKey, fresh);
        setNotice(`The preview changed: ${listText(changed)}. Check the new preview, then submit again.`);
        return;
      }
      const plan = fresh.plan, portfolioKey = keys.portfolio;
      onSubmit?.();
      // The toast uses the button's words, so a close reads "Close 10 units of your long" throughout.
      const ok = await run({ title: takeLabel(fresh.filledQty), count: plan.groups.length, build: (i) => takeIxs(connection, chain, publicKey, { portfolio: portfolioKey }, plan, i) });
      if (ok) setAmount("");
    } catch (e) {
      setNotice(`The order book could not be read, so nothing was sent. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const submitLimit = async () => {
    if (!connection || !chain || !publicKey || !keys?.book || !snap || !limitPrice || !qty || !status || busy) return;
    if (!(await acknowledge(publicKey.toBase58()))) return;
    const accounts = keys, bookKey = keys.book, orderQty = qty, flags = status.phase === "PRE_OPENING" ? ORDER_FLAG.PRICE_IMPROVE : 0;
    let slot: Slot | null = null;
    setBusy(true);
    onSubmit?.();
    try {
      const ok = await run({
        title: `Place ${side} order: ${units(orderQty, "floor")} units at ${priceMillions(limitPrice)}`,
        // The slot comes from a fresh read of the book, just before signing (see orderSlots.ts).
        build: async () => {
          const fresh = await readUserSnapshot(connection, chain, publicKey, accounts);
          slot = reserveSlot(bookKey.toBase58(), fresh.orders);
          if (!slot) throw new Error("All 8 order slots are in use or being filled. Cancel an order, then try again.");
          return placeOrderIxs(chain, publicKey, { book: bookKey }, { side: side === "long" ? "bid" : "ask", price: limitPrice, qty: orderQty, index: slot.index, flags });
        },
      });
      if (ok) setAmount("");
    } finally {
      (slot as Slot | null)?.release();
      setBusy(false);
    }
  };

  // A take on the other side of the position closes it first; past its size it opens the other side.
  const takeLabel = (q: bigint) =>
    !reducing || !position
      ? `${sideWord} ${units(q, "floor")} units`
      : q <= position.closeQty
        ? `Close ${units(q, "floor")} units of your ${position.side}`
        : `Close your ${position.side} and go ${side} ${units(q - position.closeQty, "floor")} units`;

  const action = ((): Action => {
    const blocked = (reason: string): Action => ({ label: sideWord, variant: side, reason });
    const missing = (reason: string): Action => ({ label: reason, variant: side, reason, inLabel: true });
    const inField = (reason: string): Action => ({ label: sideWord, variant: side, reason, inField: true });
    if (!publicKey) return { label: "Connect wallet to trade", variant: "primary", onClick: openConnect, reason: null };
    if (!status || !mark) return blocked(state.isError ? "Market data unavailable" : "Loading market data");
    if (accounts.isError) return blocked("Trading account lookup failed");
    if (!keys || !snap || setup.next === null) return blocked("Reading your trading account");
    const step = (n: number) => `Step ${n} of ${SETUP_STEPS.length}`;
    if (setup.next === "funds") {
      const label = "Get test funds";
      if (!faucetInfo?.enabled) return { label, variant: "primary", reason: "The test faucet is off on this deployment" };
      return { label, variant: "primary", onClick: () => faucet.mutate(), reason: null, note: `${step(2)}: test USDC, and SOL for fees` };
    }
    if (setup.next === "account") {
      const label = "Create trading account";
      if (setup.rent === null) return { label, variant: "primary", reason: setup.rentFailed ? "The account cost could not be read" : "Reading the account cost" };
      if (snap.lamports < setup.rent + FEE_RESERVE_LAMPORTS) return { label, variant: "primary", reason: `Needs ${sol(setup.rent + FEE_RESERVE_LAMPORTS, "ceil")} SOL for rent and fees` };
      return { label, variant: "primary", onClick: () => void createAccount(), reason: null, note: `${step(3)}: one transaction, ${sol(setup.rent, "ceil")} SOL rent` };
    }
    if (setup.next === "deposit") return { label: "Deposit test USDC", variant: "primary", onClick: () => openFunds("deposit"), reason: null, note: `${step(4)}: collateral for your trades` };

    if (kind === "market" && status.openBlocked && !reducing) return blocked(status.openBlocked);
    if (kind === "limit" && !status.ordersAllowed) return blocked(status.openBlocked ?? "Orders are not accepted now");
    if (kind === "limit" && freeOrderSlot(snap.orders) === null) return blocked("All 8 order slots are in use: cancel one first");
    if (kind === "limit" && !limitParsed) return missing("Enter a limit price");
    if (limitParsed && !limitParsed.ok) return inField(limitParsed.reason);
    if (kind === "limit" && !limitPrice) return blocked("Enter a limit price above zero");
    if (!amountParsed) return missing("Enter an amount");
    if (!amountParsed.ok) return inField(amountParsed.reason);
    if (!qty) return blocked("Enter an amount above zero");
    if (overBalance) return inField(OVER_BALANCE);
    if (kind === "limit") return { label: `Place ${side} order`, variant: side, onClick: () => void submitLimit(), reason: null };

    if (previewQty !== qty || preview.isFetching) return blocked("Checking the order book");
    if (preview.isError) return blocked("The order book could not be read. Edit the amount to try again.");
    const p = preview.data;
    if (!p) return blocked("Checking the order book");
    if (p.failure) return blocked(describeTxFailure(p.failure));
    if (p.filledQty === 0n) return blocked("No resting order within the trade band can fill this now.");
    return { label: takeLabel(p.filledQty), variant: side, onClick: () => void submitMarket(), reason: null };
  })();

  // The last preview stays in place, dimmed, while the next simulation runs, so the ticket does not jump.
  const [lastPreview, setLastPreview] = useState<TradePreview | null>(null);
  const fresh = preview.data && !preview.data.failure && preview.data.filledQty > 0n && previewQty === qty ? preview.data : null;
  useEffect(() => {
    if (fresh) setLastPreview(fresh);
  }, [fresh]);
  const pendingPreview = previewQty !== qty || preview.isFetching;
  const shownPreview = kind === "market" && canPreview ? (fresh ?? (pendingPreview ? lastPreview : null)) : null;
  const ready = !!portfolio && !needsAccount && !needsDeposit;
  const amountError = amountParsed && !amountParsed.ok ? amountParsed.reason : ready && overBalance ? OVER_BALANCE : null;
  const limitError = limitParsed && !limitParsed.ok ? limitParsed.reason : null;
  const conversion =
    qty !== null && sizePrice
      ? unit === "usdc"
        ? `${units(qty, "floor")} units at ${kind === "limit" ? "your limit" : "the mark"}`
        : `${usdc((qty * sizePrice) / E6)} USDC at ${kind === "limit" ? "your limit" : "the mark"}`
      : null;
  const flip =
    reducing && position && qty !== null && qty > position.closeQty
      ? `This closes your ${position.side} of ${units(position.closeQty, "floor")} units and opens a ${side} of ${units(qty - position.closeQty, "floor")} units`
      : null;
  const derived = [readAs(amountParsed), conversion, flip].filter(Boolean).join(". ") || " ";

  return (
    <div className={bare ? s.bare : s.ticket}>
      <Segmented<Kind>
        size="sm"
        block
        label="Order type"
        value={kind}
        onChange={switchKind}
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
        <AmountInput
          id={ids.limit}
          label="Limit price"
          value={limit}
          onChange={setLimit}
          error={limitError}
          aside={readAs(limitParsed)}
          suffix={<span className={s.suffix}>$m</span>}
        />
      )}

      <div className={s.amount}>
        <AmountInput
          id={ids.amount}
          label="Amount"
          size="lg"
          value={amount}
          onChange={setAmount}
          error={amountError}
          note={derived}
          describedBy={ids.reason}
          aside={
            reducing && position ? (
              <>
                Closes up to <Num>{units(position.closeQty, "floor")}</Num> units
              </>
            ) : maxQty !== null && sizePrice ? (
              <span title="What Max fills, rounded down">
                Up to <Num>{unit === "usdc" ? usdc((maxQty * sizePrice) / E6, "floor") : units(maxQty, "floor")}</Num> {unit === "usdc" ? "USDC" : "units"}
              </span>
            ) : null
          }
          suffix={
            <Segmented<Unit>
              size="sm"
              variant="onFill"
              label="Amount unit"
              value={unit}
              onChange={changeUnit}
              options={[
                { value: "usdc", label: "USDC" },
                { value: "units", label: "Units" },
              ]}
            />
          }
        />
        <div className={s.chips} role="group" aria-label={reducing ? "Share of your position" : "Share of the amount you can open"}>
          {([25n, 50n, 75n, 100n] as const).map((p) => (
            <Button key={String(p)} variant="secondary" size="sm" block className={s.chip} disabled={!ready || maxQty === null || maxQty === 0n} onClick={() => setShare(p)}>
              {p === 100n ? "Max" : `${p}%`}
            </Button>
          ))}
        </div>
      </div>


      {shownPreview && <PreviewRows p={shownPreview} stale={shownPreview !== fresh} />}
      {kind === "limit" && ready && qty && limitPrice && mk && status && (
        <LimitNotes
          qty={qty}
          limitPrice={limitPrice}
          side={side}
          band={mk.band}
          preOpening={status.phase === "PRE_OPENING"}
          reduces={reducing && position !== null && qty <= position.closeQty}
          tradeFeeBps={mk.params.tradeFeeBps}
          bestOpposite={bestOpposite(book.data?.orders, side, publicKey?.toBase58())}
        />
      )}

      {/* The action and its reason are one group. The reason line exists only once a wallet is connected: before that,
          nothing can appear there without the user acting. It holds one line; every reason that appears without input
          fits one line, so it never moves the panels below. */}
      <div className={s.action}>
        <Button variant={action.inLabel ? "secondary" : action.variant} size="lg" block disabled={action.reason !== null || busy || faucet.isPending} loading={busy || faucet.isPending} onClick={action.onClick} aria-describedby={publicKey ? ids.reason : undefined}>
          {action.label}
        </Button>
        {publicKey && (
          <p id={ids.reason} className={s.reason} aria-live="polite">
            {notice ?? (action.inField ? <span className="visually-hidden">{action.reason}</span> : action.inLabel ? null : action.reason) ?? action.note ?? " "}
          </p>
        )}
      </div>
      <p className={s.footnote}>
        Positions are 1x: each locks its full value as collateral. <TextButton onClick={showDisclosure}>Risk disclosure</TextButton>
      </p>
    </div>
  );
}

/** Best price on the other side among other traders' orders: a limit beyond it crosses resting orders. */
function bestOpposite(orders: { side: "bid" | "ask"; price: string; owner: string }[] | undefined, side: TicketSide, owner: string | undefined): bigint | null {
  const want = side === "long" ? "ask" : "bid";
  let best: bigint | null = null;
  for (const o of orders ?? []) {
    if (o.side !== want || o.owner === owner) continue;
    const p = BigInt(o.price);
    if (best === null || (want === "ask" ? p < best : p > best)) best = p;
  }
  return best;
}

function LimitNotes(props: { qty: bigint; limitPrice: bigint; side: TicketSide; band: { low: bigint; high: bigint }; preOpening: boolean; reduces: boolean; tradeFeeBps: bigint; bestOpposite: bigint | null }) {
  const { qty, limitPrice, side, band, preOpening, reduces, tradeFeeBps, bestOpposite: best } = props;
  const value = (qty * limitPrice) / E6;
  const fee = (value * tradeFeeBps + 9_999n) / 10_000n;
  const outside = limitPrice < band.low || limitPrice > band.high;
  const crosses = best !== null && (side === "long" ? limitPrice >= best : limitPrice <= best);
  return (
    <div className={s.preview}>
      <dl className={s.rows}>
        <Row label="Order value">
          <Num>{usdc(value)}</Num> USDC
        </Row>
        {reduces ? (
          <Row label={<Term definition="A fill on the other side of your position reduces it. Reducing needs no margin and pays no trade fee.">Margin when it fills</Term>}>
            None, it reduces your position
          </Row>
        ) : (
          <Row
            label={
              <Term definition={`When the order fills, a new position needs 100% of its value as initial margin plus the ${percentBps(Number(tradeFeeBps))} trade fee. Orders do not reserve collateral.`}>
                Margin when it fills
              </Term>
            }
          >
            <Num>{usdc(value + fee)}</Num> USDC
          </Row>
        )}
      </dl>
      {preOpening && <p className={s.hint}>Your order rests in your book. It fills at the opening price if that price is at least as good as your limit.</p>}
      {!preOpening && outside && <p className={s.hint}>This price is outside the trade band. The order rests until the mark comes within reach.</p>}
      {!preOpening && crosses && <p className={s.hint}>This price crosses resting orders. Orders do not fill each other by themselves: use Market to take them.</p>}
    </div>
  );
}
