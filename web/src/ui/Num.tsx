import { price as exact, usdMillions } from "../lib/format";

/** A number shown as a value: tabular digits, so columns align and changing values do not jitter. */
export function Num({ children, className }: { children: string; className?: string }) {
  return <span className={className ? `num ${className}` : "num"}>{children}</span>;
}

/**
 * A price in running text: "$9.99m", with the exact six-decimal value on hover. Price columns headed "($m)" use four
 * decimals instead, and the exact mark appears in the Mark stat and the ticket.
 */
export function Price({ value }: { value: bigint }) {
  return (
    <span className="num" title={`${exact(value)} ($m)`}>
      {usdMillions(value)}
    </span>
  );
}
