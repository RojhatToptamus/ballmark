// The market's fills, newest first, from the indexer (GET /history/trades).
import { useNow } from "../hooks/useNow";
import { ago, fullTime, price, units } from "../lib/format";
import { isSimulated, operatorIndex, operatorOf } from "../lib/operator";
import { useNetwork } from "../network/NetworkProvider";
import { useTrades } from "../network/queries";
import { Tag } from "../ui/Tag";
import { Term } from "../ui/Tip";
import { OperatorChip } from "./OperatorChip";
import { Num } from "../ui/Num";
import { Empty, Failure, Loading, Stale } from "../ui/states";
import { usePrecision } from "./precision";
import t from "./table.module.css";

export function TradesTape() {
  const trades = useTrades();
  const now = useNow(5_000);
  const [precision] = usePrecision();
  const { config } = useNetwork();
  const ops = operatorIndex(config.data);
  if (!trades.data) return trades.isError ? <Failure title="Trades unavailable" error={trades.error} /> : <Loading />;
  if (trades.data.items.length === 0) return <Empty title="No trades yet">Fills appear here when a taker trades against a resting order.</Empty>;
  return (
    <div className={t.scroll}>
      <Stale error={trades.isError ? trades.error : null} />
      <table className={t.table}>
        <thead>
          <tr>
            <th scope="col" className={t.time}>Time</th>
            <th scope="col">Taker</th>
            <th scope="col" className={t.num}>Price (€m)</th>
            <th scope="col" className={t.num}>Size (units)</th>
            {ops.size > 0 && <th scope="col">Parties</th>}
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
              {ops.size > 0 && (
                <td>
                  {isSimulated(ops, x.taker.owner, x.maker.owner) ? (
                    <Term definition="Both sides are test accounts run by the operator. This fill is simulated activity and is not counted as users' volume.">
                      <Tag>Simulated</Tag>
                    </Term>
                  ) : (
                    <OperatorChip account={operatorOf(ops, x.taker.owner) ?? operatorOf(ops, x.maker.owner)} />
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
