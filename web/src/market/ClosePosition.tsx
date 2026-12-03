// Closing a position. A close needs a counterparty: it fills resting orders on the other side, through the same
// preview and send flow as a take (REDUCE_ONLY orders become eligible). When no order within the trade band can
// take it, the position cannot be closed now; the dialog says so instead of failing.
import { describeFailure as describeTxFailure, orderFromWire, previewTake, takeIxs, type TakeRequest, type TradePreview } from "@ballmark/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { price, units } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useBook, useTradingAccounts, useUserSnapshot } from "../network/queries";
import { useTx } from "../tx/TxProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { TradePreviewRows } from "./TradePreview";
import s from "./ClosePosition.module.css";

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
  const request: TakeRequest | null = position && publicKey ? { side: position.side === "long" ? "sell" : "buy", qty: position.closeQty, reduce: true, excludeOwner: publicKey } : null;
  const key = ["closePreview", publicKey?.toBase58(), position?.side, position?.closeQty.toString(), ordersKey, snap?.market.markPrice.toString()];
  const preview = useQuery<TradePreview>({
    queryKey: key,
    queryFn: () => previewTake(connection!, chain!, publicKey!, { portfolio: keys!.portfolio! }, request!, orders),
    enabled: open && request !== null && connection !== null && chain !== null && !!keys?.portfolio,
    staleTime: Infinity,
    gcTime: 30_000,
  });

  const submit = async () => {
    const shown = preview.data;
    if (!shown || !request || !connection || !chain || !publicKey || !keys?.portfolio) return;
    setBusy(true);
    setNotice(null);
    try {
      const fresh = await previewTake(connection, chain, publicKey, { portfolio: keys.portfolio }, request, orders);
      if (fresh.failure || fresh.filledQty !== shown.filledQty || fresh.averagePrice !== shown.averagePrice) {
        queryClient.setQueryData(key, fresh);
        setNotice("The order book changed. Check the new preview, then close again.");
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
  const body = (() => {
    if (!position || !band) return <p className={s.note}>There is no open position.</p>;
    if (preview.isPending) return <p className={s.note}>Checking the order book.</p>;
    if (preview.isError || !p) return <p className={s.note}>The close could not be checked. Try again.</p>;
    if (p.failure) return <p className={s.note}>{describeTxFailure(p.failure)}</p>;
    if (p.filledQty === 0n)
      return (
        <p className={s.note}>
          This position cannot be closed right now. Closing needs a resting order on the other side within the trade band, {price(band.low, 4)} to{" "}
          {price(band.high, 4)}, and there is none. A limit order on the other side closes it when someone takes it.
        </p>
      );
    return <TradePreviewRows p={p} requested={position.closeQty} />;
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
