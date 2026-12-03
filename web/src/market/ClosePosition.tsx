// Closing a position. A close needs a counterparty: it fills resting orders on the other side, through the same
// preview and send flow as a take (REDUCE_ONLY orders become eligible). When no order within the trade band can
// take it, the position cannot be closed now; the dialog says so instead of failing.
import { describeFailure as describeTxFailure, orderFromWire, previewTake, takeIxs } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { units } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useBook, useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { Eur } from "../ui/Num";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { closeRequest } from "./closePlan";
import { listText, previewChanges } from "./previewChanges";
import { TradePreviewRows } from "./TradePreview";
import s from "./ClosePosition.module.css";

// After auto-deleveraging the core stores a position as raw basis times an index. Rounding in that product can leave
// a few raw units (0.000001 each) on the other side after a full close. Measured on localnet: 1 raw unit with a
// long index near 0.46. A remainder this small is not treated as a flip.
const CLOSE_DUST = 10n;

/** True when a close would leave a real position on the other side, or a larger one on the same side. */
function overshoots(now: { side: string; qty: bigint }, after: { side: string; qty: bigint } | null): boolean {
  if (!after) return false;
  return after.side !== now.side ? after.qty > CLOSE_DUST : after.qty > now.qty;
}

export function ClosePositionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { connection, chain } = useNetwork();
  const { publicKey } = useWallet();
  const keys = useTradingAccounts(publicKey).data;
  const snap = useUserSnapshot(publicKey).data;
  const book = useBook();
  const run = useTx();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const position = snap?.portfolio?.position ?? null;
  const band = snap?.market.band;
  const orders = useMemo(() => (book.data ? book.data.orders.map(orderFromWire) : []), [book.data]);
  const ordersKey = book.data?.orders.map((o) => `${o.book}:${o.index}:${o.price}:${o.qty}`).join("|") ?? "";
  const key = ["closePreview", publicKey?.toBase58(), position?.side, position?.closeQty.toString(), position?.rawBasis.toString(), ordersKey, snap?.market.markPrice.toString(), snap?.portfolio?.capital.toString()];
  // The close quantity comes from the SDK's planClose (see closePlan.ts), then the take is simulated.
  const check = async () => {
    const close = await closeRequest(connection!, chain!, publicKey!, position!, orders);
    return { ...close, preview: await previewTake(connection!, chain!, publicKey!, { portfolio: keys!.portfolio! }, close.request, orders) };
  };
  const preview = useQuery<Awaited<ReturnType<typeof check>>>({
    queryKey: key,
    queryFn: check,
    enabled: open && position !== null && publicKey !== null && connection !== null && chain !== null && !!keys?.portfolio,
    staleTime: Infinity,
    gcTime: 30_000,
  });

  const submit = async () => {
    const shown = preview.data;
    if (!shown || !position || !connection || !chain || !publicKey || !keys?.portfolio) return;
    setBusy(true);
    setNotice(null);
    try {
      const next = await check();
      const fresh = next.preview;
      // The position itself may have changed since the dialog opened (a resting order filled): the close quantity
      // must be the one the chain reports now, or the close could flip the position.
      const now = fresh.before?.position ?? null;
      if (!now || now.side !== position.side || now.closeQty !== position.closeQty) {
        setNotice(now ? "Your position changed. Check the new preview, then close again." : "There is no open position any more.");
        void queryClient.invalidateQueries({ queryKey: ["snapshot"] });
        return;
      }
      const after = fresh.after?.position ?? null;
      if (overshoots(now, after)) {
        queryClient.setQueryData(key, next);
        setNotice("This close would open a position on the other side, so it was not sent. Check the new preview.");
        return;
      }
      const changed = previewChanges(shown.preview, fresh);
      if (changed.length) {
        queryClient.setQueryData(key, next);
        setNotice(`The preview changed: ${listText(changed)}. Check the new preview, then close again.`);
        return;
      }
      const plan = fresh.plan, portfolio = keys.portfolio;
      onOpenChange(false);
      await run({ title: `Close ${units(fresh.filledQty, "floor")} units`, count: plan.groups.length, build: (i) => takeIxs(connection, chain, publicKey, { portfolio }, plan, i) });
    } catch (e) {
      setNotice(`The close could not be checked. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const p = preview.data?.preview;
  const body = (() => {
    if (!position || !band) return <p className={s.note}>There is no open position.</p>;
    if (preview.isPending) return <p className={s.note}>Checking the order book.</p>;
    if (preview.isError || !p) return <p className={s.note}>The close could not be checked. Try again.</p>;
    if (p.failure) return <p className={s.note}>{describeTxFailure(p.failure)}</p>;
    if (p.filledQty === 0n)
      return (
        <p className={s.note}>
          This position cannot be closed right now. Closing needs a resting order on the other side within the trade band, <Eur value={band.low} /> to{" "}
          <Eur value={band.high} />, and there is none. A limit order on the other side closes it when someone takes it.
        </p>
      );
    const after = p.after?.position ?? null;
    return (
      <>
        <TradePreviewRows p={p} requested={preview.data!.closable} />
        {after && after.side !== position.side && !overshoots(position, after) && (
          <p className={s.note}>A rounding remainder of {units(after.qty, "floor")} units on the other side stays open after this close. It comes from rounding in the position index after auto-deleveraging.</p>
        )}
      </>
    );
  })();
  const closable = p && !p.failure && p.filledQty > 0n;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Close position"
      description={position ? `${position.side === "long" ? "Long" : "Short"} ${units(position.qty, "floor")} units. The close fills resting orders on the other side.` : undefined}
    >
      <div className={s.body}>
        {body}
        {notice && (
          <p className={s.notice} role="status">
            {notice}
          </p>
        )}
        <Button variant="primary" size="lg" block disabled={!closable || busy} loading={busy} onClick={() => void submit()}>
          {closable ? `Close ${units(p.filledQty, "floor")} units` : "Close position"}
        </Button>
      </div>
    </Dialog>
  );
}
