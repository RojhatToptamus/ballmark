// The persistent notice during a transfer fixing: the claimed fee, the mark, what still works, and the carry
// progressing live. Every number comes from GET /state, the claim (GET /fixings/:id) and the market's parameters.
import type { MarketState } from "@ballmark/sdk/api-types";
import { Link } from "react-router";
import { eurMillions, integer, percentBps, percentE6 } from "../lib/format";
import { carrySteps } from "../lib/market";
import { useFixing } from "../network/queries";
import { Eur, Num } from "../ui/Num";
import { Skeleton } from "../ui/states";
import s from "./FixingBanner.module.css";

export function FixingBanner({ state, maxMoveBps }: { state: MarketState; maxMoveBps: number }) {
  const claimId = state.activeClaimId;
  const claim = useFixing(claimId ?? "", claimId !== null).data;
  const mark = BigInt(state.markPrice);
  const review = state.phase === "FIXING_UNDER_REVIEW";
  const fee = claim ? BigInt(claim.feeEur) : null;
  const from = claim?.execution?.fromMark ? BigInt(claim.execution.fromMark) : null;
  // Share of the move done so far, E6. Only once the carry has started from a known mark.
  const progress = !review && fee !== null && from !== null && fee !== from ? clamp((((mark - from) * 1_000_000n) / (fee - from))) : null;
  const total = fee !== null && from !== null ? carrySteps(from, fee, maxMoveBps) : null;
  const done = claim?.execution?.steps ?? null;

  return (
    <div className={s.banner} role="region" aria-label="Transfer fixing">
      <p className={s.title}>
        <span>
          {review ? "Transfer under review" : "Transfer fixing in progress"}
          {claim && fee !== null && (
            <>
              {": "}
              <Link to={`/transfers/${encodeURIComponent(claim.id)}`}>
                {claim.player}, {eurMillions(fee)}
              </Link>
            </>
          )}
        </span>
      </p>
      <p className={s.text}>
        {review
          ? "An administrator is checking an official transfer. If it is approved, the mark moves to the fee. If it is rejected, the market returns to its state before the review."
          : `The mark moves to the fee in steps of at most ${percentBps(maxMoveBps)} per oracle update, and every open position is re-priced as it moves.`}{" "}
        New positions are off on-chain. Closing through the book and withdrawing free collateral still work.
        {!review && " Positions that fall below their maintenance margin are liquidated as the mark moves."}
      </p>
      {/* While the proposal loads, its progress block is held by a placeholder of about its height. */}
      {!review && claimId !== null && fee === null && <Skeleton width="min(40ch, 100%)" lines={2} />}
      {!review && fee !== null && (
        <div className={s.progress}>
          <div className={s.numbers}>
            <span>
              Mark <Eur value={mark} /> of <Eur value={fee} />
            </span>
            {progress !== null && <Num>{percentE6(progress, 0)}</Num>}
          </div>
          {progress !== null && (
            <div className={s.track} role="progressbar" aria-label="Move of the mark to the fee" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(progress / 10_000n)}>
              <div className={s.fill} style={{ transform: `scaleX(${Number(progress) / 1_000_000})` }} />
            </div>
          )}
          {done !== null && total !== null && (
            <p className={s.steps}>
              <Num>{integer(done)}</Num> of <Num>{integer(total)}</Num> oracle updates
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const clamp = (v: bigint) => (v < 0n ? 0n : v > 1_000_000n ? 1_000_000n : v);
