// Closing a position. A close needs a counterparty: it fills resting orders on the other side, through the same
// preview and send flow as a take (REDUCE_ONLY orders become eligible). The SDK's previewClose reads the position
// itself and plans each fill as the core executes it, so the close ends at exactly zero, also after
// auto-deleveraging. When no order within the trade band can take it, the position cannot be closed now; the dialog
// says so instead of failing.
import { describeFailure as describeTxFailure, orderFromWire, previewClose, takeIxs, type TradePreview } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { units } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useBook, useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { Price } from "../ui/Num";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { listText, previewChanges } from "./previewChanges";
import { TradePreviewRows } from "./TradePreview";
import s from "./ClosePosition.module.css";

/** True when a close would open a position on the other side, or leave a larger one on the same side. */
function overshoots(now: { side: string; qty: bigint }, after: { side: string; qty: bigint } | null): boolean {
  if (!after) return false;
  return after.side !== now.side || after.qty > now.qty;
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
  const check = () => previewClose(connection!, chain!, publicKey!, { portfolio: keys!.portfolio! }, orders);
  const preview = useQuery<TradePreview>({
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
      const fresh = await check();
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
        queryClient.setQueryData(key, fresh);
        setNotice("This close would open a position on the other side, so it was not sent. Check the new preview.");
        return;
      }
      const changed = previewChanges(shown, fresh);
      if (changed.length) {
        queryClient.setQueryData(key, fresh);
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

  const p = preview.data;
  // The SDK plans a close to end at exactly zero; this guard stays in case the simulation says otherwise.
  const flips = !!p && !!position && overshoots(p.before?.position ?? position, p.after?.position ?? null);
  const body = (() => {
    if (!position || !band) return <p className={s.note}>There is no open position.</p>;
    if (preview.isPending) return <p className={s.note}>Checking the order book.</p>;
    if (preview.isError || !p) return <p className={s.note}>The close could not be checked. Try again.</p>;
    if (p.failure) return <p className={s.note}>{describeTxFailure(p.failure)}</p>;
    if (p.filledQty === 0n)
      return (
        <p className={s.note}>
          This position cannot be closed right now. Closing needs a resting order on the other side within the trade band, <Price value={band.low} /> to{" "}
          <Price value={band.high} />, and there is none. A limit order on the other side closes it when someone takes it.
        </p>
      );
    return (
      <>
        <TradePreviewRows p={p} />
        {flips && <p className={s.note}>This close would open a position on the other side, so it cannot be sent. Try again when the book changes.</p>}
      </>
    );
  })();
  const closable = p && !p.failure && p.filledQty > 0n && !flips;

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
