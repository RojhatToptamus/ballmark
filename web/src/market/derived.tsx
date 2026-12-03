// Values derived from indexed history: a signed P&L, or a dash with the reason it is not derived.
import { DASH, MINUS, usdc, withSign } from "../lib/format";
import { Num } from "../ui/Num";
import { InfoTip } from "../ui/Tip";
import t from "./table.module.css";

/** A derived value that is not shown, with the reason. */
export function NotDerived({ reason }: { reason: string }) {
  return (
    <>
      {DASH} <InfoTip label="Why this is not shown">{reason}</InfoTip>
    </>
  );
}

/** A signed USDC amount, colored by its sign. */
export function Pnl({ value }: { value: bigint }) {
  return (
    <span className={value > 0n ? t.long : value < 0n ? t.short : undefined}>
      <Num>{value < 0n ? `${MINUS}${usdc(-value)}` : withSign(value, usdc(value))}</Num>
    </span>
  );
}

