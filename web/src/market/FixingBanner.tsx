// The persistent notice about a transfer fee. While the fee is on its way (on UMA, or carried to Solana by Wormhole) the
// market trades as usual and the notice names the stage and when the challenge period ends. During the walk it shows
// the mark moving to the fee. Every number comes from GET /state, the claim (GET /fixings/:id) and the market's
// parameters.
import type { MarketState } from "@ballmark/sdk/api-types";
import { Link } from "react-router";
import { usdMillions, integer, percentBps, percentE6 } from "../lib/format";
import { carrySteps } from "../lib/market";
import { claimPath, pendingStage, stageSummary, transferStage } from "../lib/transfer";
import { useNow } from "../hooks/useNow";
import { useCurrentMarket } from "../markets/MarketSelect";
import { useFixing } from "../network/queries";
import { Price, Num } from "../ui/Num";
import { Skeleton } from "../ui/states";
import s from "./FixingBanner.module.css";

export function FixingBanner({ state, maxMoveBps }: { state: MarketState; maxMoveBps: number }) {
  const claimId = state.activeClaimId;
  const claim = useFixing(claimId ?? "", claimId !== null).data;
  const market = useCurrentMarket();
  const now = useNow(1_000);
  const mark = BigInt(state.markPrice);
  // A fee on its way: the market is open and the claim is on UMA or carried by Wormhole. The walk is phase FIXING_*.
  const review = !state.phase.startsWith("FIXING_");
  const stage = claim ? transferStage(claim, now) : null;
  const summary = claim && review && stage !== null && pendingStage(stage) ? stageSummary(claim, now) : null;
  const fee = claim ? BigInt(claim.feeUsd) : null;
  const from = claim?.execution?.fromMark ? BigInt(claim.execution.fromMark) : null;
  // Share of the move done so far, E6. Only once the carry has started from a known mark.
  const progress = !review && fee !== null && from !== null && fee !== from ? clamp((((mark - from) * 1_000_000n) / (fee - from))) : null;
  const total = fee !== null && from !== null ? carrySteps(from, fee, maxMoveBps) : null;
  const done = claim?.execution?.steps ?? null;

  return (
    <div className={s.banner} role="region" aria-label="Transfer fixing">
      <p className={s.title}>
        <span>
          {review ? (summary?.title ?? "Transfer fee on its way") : "Transfer fixing in progress"}
          {claim && fee !== null && market && (
            <>
              {": "}
              <Link to={claimPath(market, claim.id)}>
                {claim.player}, {usdMillions(fee)}
              </Link>
            </>
          )}
        </span>
      </p>
      <p className={s.text}>
        {review ? (
          <>
            {summary?.text ?? "A transfer fee is on its way through UMA and Wormhole. The market trades as usual."} When the fee reaches Solana, new
            positions turn off and the mark moves to the fee in steps of at most {percentBps(maxMoveBps)}; every open position is re-priced. The
            claimed fee is public now, so resting orders near the current mark can be taken by traders who expect the fixing.
          </>
        ) : (
          <>
            The mark moves to the fee in steps of at most {percentBps(maxMoveBps)} per oracle update, and every open position is re-priced as it
            moves. New positions are off on-chain. Closing through the book and withdrawing free collateral still work. Positions that fall below
            their maintenance margin are liquidated as the mark moves.
          </>
        )}
      </p>
      {/* While the proposal loads, its progress block is held by a placeholder of about its height. */}
      {!review && claimId !== null && fee === null && <Skeleton width="min(40ch, 100%)" lines={2} />}
      {!review && fee !== null && (
        <div className={s.progress}>
          <div className={s.numbers}>
            <span>
              Mark <Price value={mark} /> of <Price value={fee} />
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
              <Num>{integer(done)}</Num> of about <Num>{integer(total)}</Num> oracle updates
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const clamp = (v: bigint) => (v < 0n ? 0n : v > 1_000_000n ? 1_000_000n : v);
