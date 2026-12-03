// The market's fills, newest first, from the indexer (GET /history/trades).
import { useNow } from "../hooks/useNow";
import { describeFailure } from "../lib/failure";
import { ago, fullTime, price, units } from "../lib/format";
import { useTrades } from "../network/queries";
import { Num } from "../ui/Num";
import { Delayed, Empty, Failure, Loading } from "../ui/states";
import { usePrecision } from "./precision";
import t from "./table.module.css";

export function TradesTape() {
  const trades = useTrades();
  const now = useNow(5_000);
  const [precision] = usePrecision();
  if (!trades.data) return trades.isError ? <Failure title="Trades unavailable">{describeFailure(trades.error)}</Failure> : <Loading />;
  if (trades.data.items.length === 0) return <Empty title="No trades yet">Fills appear here when a taker trades against a resting order.</Empty>;
  return (
    <div className={t.scroll}>
      {trades.isError && <Delayed>Not updated: {describeFailure(trades.error)}</Delayed>}
      <table className={t.table}>
        <thead>
          <tr>
            <th scope="col" className={t.time}>Time</th>
            <th scope="col">Taker</th>
            <th scope="col" className={t.num}>Price (€m)</th>
            <th scope="col" className={t.num}>Size (units)</th>
          </tr>
        </thead>
        <tbody>
          {trades.data.items.map((x) => (
            <tr key={x.id}>
              <td>
                {x.blockTime ? (
                  <time title={fullTime(x.blockTime * 1000)}>
                    {ago(x.blockTime * 1000, now)}
                  </time>
                ) : (
                  <>
                    Slot <Num>{String(x.slot)}</Num>
                  </>
                )}
              </td>
              <td className={x.takerSide === "buy" ? t.long : t.short}>{x.takerSide === "buy" ? "Buy" : "Sell"}</td>
              <td className={t.num}>
                <Num>{price(BigInt(x.price), precision)}</Num>
              </td>
              <td className={t.num}>
                <Num>{units(BigInt(x.qty), "floor")}</Num>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
