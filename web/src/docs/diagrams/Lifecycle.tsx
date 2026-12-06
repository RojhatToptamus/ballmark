// The way of a transfer fee from an official disclosure to the mark, as one timeline in two phases. The steps are
// those of TransferFeeOracle.sol, FixingFeed.lean and the guardian's fixing (docs/ORACLE.md).
import type { ReactNode } from "react";
import s from "./diagrams.module.css";

interface Step { where: "Ballmark" | "Sepolia" | "Wormhole" | "Solana"; title: string; who: string; text: ReactNode }

const VERIFY: Step[] = [
  { where: "Ballmark", title: "Proposal", who: "Anyone", text: "The fee, its source and the official document are stored. This step is optional." },
  { where: "Sepolia", title: "Assertion", who: "Operator, or anyone on the contract", text: "The fee is asserted on UMA's Optimistic Oracle with a bond." },
  { where: "Sepolia", title: "Challenge period", who: "Anyone can dispute", text: "300 seconds on the live market. A dispute goes to UMA's vote. A false assertion stops here." },
  { where: "Sepolia", title: "Settlement and publication", who: "Anyone", text: "UMA records the fee as true. The contract sends one Wormhole message with the market and the fee." },
  { where: "Wormhole", title: "Signature", who: "Wormhole Guardians", text: "The Guardians sign the message." },
];
const FIX: Step[] = [
  { where: "Solana", title: "Delivery", who: "Anyone", text: "The signed message is posted on Solana. FixingFeed accepts it only from Ballmark's contract, for this market." },
  { where: "Solana", title: "Walk", who: "Anyone can crank; the operator does", text: "The mark steps toward the fee, at most 3% per update. New positions are off. The keeper liquidates on the way." },
  { where: "Solana", title: "End", who: "Operator", text: "At the fee, the open-interest cap returns. About a minute later, trades move the mark again." },
];

function Phase({ title, note, steps, start }: { title: string; note: string; steps: Step[]; start: number }) {
  return (
    <div className={s.phase}>
      <p className={s.phaseHead}>
        {title} <span className={s.phaseNote}>{note}</span>
      </p>
      <ol className={s.steps} start={start}>
        {steps.map((st, i) => (
          <li key={st.title} className={s.step}>
            <span className={s.stepNo} aria-hidden="true">{start + i}</span>
            <div className={s.stepBody}>
              <p className={s.stepTitle}>
                {st.title} <span className={`${s.where} ${s[`w${st.where}`]}`}>{st.where}</span>
              </p>
              <p className={s.stepText}>{st.text}</p>
              <p className={s.stepWho}>{st.who}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Lifecycle() {
  return (
    <div className={s.lifecycle}>
      <Phase title="Verification" note="Nothing changes on Solana" steps={VERIFY} start={1} />
      <Phase title="Fixing" note="Positions are re-priced" steps={FIX} start={VERIFY.length + 1} />
    </div>
  );
}
