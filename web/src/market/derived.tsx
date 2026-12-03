// Values derived from indexed history: a signed P&L, or a dash with the reason it is not derived.
import { DASH, MINUS, usdc, withSign } from "../lib/format";
import { Num } from "../ui/Num";
import { InfoTip } from "../ui/Tip";
import t from "./table.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

/** A derived value that is not shown, with the reason. */
export function NotDerived({ reason }: { reason: string }) {
  return (
    <>
      {DASH} <InfoTip label="Why this is not shown">{reason}</InfoTip>
    </>
  );
}

/** A signed USDC amount, colored by its sign. An amount that rounds to 0.00 has no sign and no color. */
export function Pnl({ value }: { value: bigint }) {
  const text = usdc(value < 0n ? -value : value);
  const zero = text === "0.00";
  return (
    <span className={zero ? undefined : value > 0n ? t.long : value < 0n ? t.short : undefined}>
      <AnimatedNumber text={zero ? text : value < 0n ? `${MINUS}${text}` : withSign(value, text)} value={value} />
    </span>
  );
}

