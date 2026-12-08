// One transfer proposal for the operator's decision (/admin/proposals/:slug/:id): the facts beside the stored document,
// a note, and the decisions its status allows. Every decision opens a confirmation that says what it does. The page
// selects the proposal's market for the whole app, so every read and the decision use that market.
import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiFailure, type Decision } from "../../lib/api";
import { describeRefusal } from "../../lib/failure";
import { changePercentE6, fullTime, integer, MINUS, percentBps, units, usdMillions } from "../../lib/format";
import { carrySteps } from "../../lib/market";
import { claimPath } from "../../lib/transfer";
import { useRouteMarket } from "../../markets/routeMarket";
import { useNetwork } from "../../network/NetworkProvider";
import { useFixing, useFixings, useMarketState } from "../../network/queries";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { ArrowLeft } from "../../ui/icons";
import { Num, Price } from "../../ui/Num";
import { PageHeader } from "../../ui/PageHeader";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states";
import a from "../AdminPage.module.css";
import { ClaimStatusText } from "../claims";
import { DocumentView } from "../DocumentView";
import s from "../pages.module.css";
import { useAfterDecision } from "./session";

export function ProposalPage() {
  const { slug = "", id = "" } = useParams();
  const route = useRouteMarket(slug);
  const claim = useFixing(id, route.ready);
  const name = route.summary?.player.name;
  return (
    <div className={s.page}>
      <Link to="/admin" className={s.back}>
        <ArrowLeft />
        Operator
      </Link>
      <PageHeader title="Transfer proposal" meta={name ? `${name}'s market` : <Skeleton width="18ch" />} />
      {route.missing ? (
        <div className={s.section}>
          <Empty title="Market not found">There is no market {slug}.</Empty>
        </div>
      ) : claim.data && route.ready ? (
        <ClaimReview claim={claim.data} market={slug} />
      ) : claim.error instanceof ApiFailure && claim.error.status === 404 ? (
        <div className={s.section}>
          <Empty title="Proposal not found">This market has no proposal {id}.</Empty>
        </div>
      ) : claim.isError || (route.markets.isError && !route.markets.data) ? (
        <div className={s.section}>
          <Failure title="Proposal unavailable" error={claim.error ?? route.markets.error} />
        </div>
      ) : (
        <div className={s.section}>
          <Loading />
        </div>
      )}
    </div>
  );
}

/**
 * The proposal, in this order: title, status, the facts beside the stored document, the note, the decisions
 * its status allows. Every decision opens a confirmation that says what it does.
 */
function ClaimReview({ claim: c, market: slug }: { claim: TransferClaimView; market: string }) {
  const { config, market } = useNetwork();
  const state = useMarketState().data;
  const others = useFixings().data?.find((x) => x.id !== c.id && (x.status === "UNDER_REVIEW" || x.status === "APPROVED" || x.status === "CARRYING"));
  const after = useAfterDecision();
  const id = useId();
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState<Decision | null>(null);
  const decide = useMutation<TransferClaimView, unknown, Decision>({
    mutationFn: (d) => api.decide(market, c.id, d, { note: note.trim() || undefined }),
    onSuccess: () => {
      setNote("");
      setConfirming(null);
      after.done();
    },
    onError: after.failed,
  });

  const fee = BigInt(c.feeUsd);
  const mark = state ? BigInt(state.markPrice) : null;
  const bps = config.data?.market.params.maxMoveBps;
  const busy = decide.isPending;
  const error = decide.isError ? describeRefusal(decide.error) : null;
  const open = (d: Decision) => {
    decide.reset();
    setConfirming(d);
  };
  const close = (o: boolean) => {
    if (!o && !busy) setConfirming(null);
  };

  return (
    <article className={a.review} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={a.claimTitle}>
        <Link to={claimPath(slug, c.id)} title="The public page of this proposal, with every decision on it">
          {c.player}, {usdMillions(fee)}
        </Link>
      </h2>
      <ClaimStatusText status={c.status} />
      <div className={a.body}>
        <dl className={s.facts}>
          <Fact label="Target mark (fee)">
            <Price value={fee} />
          </Fact>
          <Fact label="Current mark">{mark !== null ? <Price value={mark} /> : <Skeleton width="7ch" />}</Fact>
          <Fact label="Move">{mark !== null ? <Num>{changePercentE6(((fee - mark) * 1_000_000n) / mark)}</Num> : <Skeleton width="6ch" />}</Fact>
          <Fact label="Source">{c.source}</Fact>
          <Fact label="Proposed by">{c.proposer}</Fact>
          <Fact label="SHA-256">
            <span className={s.mono}>{c.document.sha256}</span>
          </Fact>
        </dl>
        <div className={a.document}>
          <DocumentView claim={c} />
        </div>
      </div>

      <label htmlFor={`${id}-note`} className={s.label}>
        Note, recorded with the decision
      </label>
      <textarea id={`${id}-note`} className={a.note} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />

      {c.status === "UNDER_REVIEW" && (
        <p className={a.hint}>
          {c.uma?.disputed
            ? "Disputed on UMA. UMA's vote decides; nothing to do here."
            : `Asserted on UMA. If nobody disputes it before ${c.uma ? fullTime(c.uma.challengeEndsAt * 1000) : "the challenge period ends"}, the fee is verified and moves the mark. Nothing to decide here.`}
        </p>
      )}
      {c.status === "PROPOSED" && others && <p className={a.hint}>Another transfer fee is {others.status === "UNDER_REVIEW" ? "on UMA" : "in progress"}. The newest verified fee is the one the market keeps.</p>}
      {c.status === "PROPOSED" && (
        <div className={a.decisions}>
          <Button variant="primary" disabled={busy} onClick={() => open("review")}>
            Submit to UMA
          </Button>
          <Button variant="short" disabled={busy} onClick={() => open("reject")}>
            Drop
          </Button>
        </div>
      )}

      <Dialog
        open={confirming === "reject"}
        onOpenChange={close}
        title="Drop this proposal?"
        description="A dropped proposal is final. It was never submitted to UMA and has no effect."
      >
        <Confirm busy={busy} error={error} onCancel={() => close(false)} onConfirm={() => decide.mutate("reject")} label="Drop" variant="short" />
      </Dialog>
      <Dialog
        open={confirming === "review"}
        onOpenChange={close}
        title="Submit this transfer fee to UMA?"
        description="The guardian asserts the fee on UMA's optimistic oracle and posts the bond. Anyone can dispute it during the challenge period; a lost dispute costs the bond. If nobody disputes, the fee is verified, and the on-chain oracle moves the mark to it in steps. Every open position is re-priced in place. This cannot be undone."
      >
        {mark !== null && bps !== undefined && (
          <SubmitSummary fee={fee} mark={mark} maxMoveBps={bps} oi={state ? { long: BigInt(state.oiLong), short: BigInt(state.oiShort) } : null} />
        )}
        <SubmitConfirm busy={busy} error={error} onCancel={() => close(false)} onSubmit={() => decide.mutate("review")} fee={fee} />
      </Dialog>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Confirm(props: { busy: boolean; error: string | null; onCancel: () => void; onConfirm: () => void; label: string; variant?: "primary" | "short" }) {
  return (
    <>
      {props.error && (
        <p className={a.problem} role="alert">
          {props.error}
        </p>
      )}
      <div className={a.actions}>
        <Button variant="secondary" onClick={props.onCancel} disabled={props.busy}>
          Cancel
        </Button>
        <Button variant={props.variant ?? "primary"} loading={props.busy} onClick={props.onConfirm}>
          {props.label}
        </Button>
      </div>
    </>
  );
}

function SubmitSummary({ fee, mark, maxMoveBps, oi }: { fee: bigint; mark: bigint; maxMoveBps: number; oi: { long: bigint; short: bigint } | null }) {
  const steps = carrySteps(mark, fee, maxMoveBps);
  const up = fee > mark;
  return (
    <>
      <dl className={a.summary}>
        <dt>Target mark (fee)</dt>
        <dd>
          <Price value={fee} />
        </dd>
        <dt>Current mark</dt>
        <dd>
          <Price value={mark} />
        </dd>
        <dt>Move</dt>
        <dd>
          {up ? "+" : fee < mark ? MINUS : ""}
          <Price value={up ? fee - mark : mark - fee} /> (<Num>{changePercentE6(((fee - mark) * 1_000_000n) / mark)}</Num>)
        </dd>
        <dt>Oracle updates</dt>
        <dd>
          {steps === null ? (
            "Too many to count"
          ) : (
            <>
              About <Num>{integer(steps)}</Num> {steps === 1 ? "step" : "steps"} of up to <Num>{percentBps(maxMoveBps)}</Num>, after the challenge period
            </>
          )}
        </dd>
        {oi !== null && (
          <>
            <dt>Open positions</dt>
            <dd>
              Long <Num>{units(oi.long, "floor")}</Num>, short <Num>{units(oi.short, "floor")}</Num> units
            </dd>
          </>
        )}
      </dl>
      <p className={a.warning}>
        {up ? "Short" : "Long"} positions lose as the mark moves. Those that fall below their maintenance margin are liquidated. {up ? "Long" : "Short"}{" "}
        positions gain, but they can be reduced by auto-deleveraging and paid less than the full move, because profit is paid only from the
        other side's collateral.
      </p>
    </>
  );
}

function SubmitConfirm({ busy, error, onCancel, onSubmit, fee }: { busy: boolean; error: string | null; onCancel: () => void; onSubmit: () => void; fee: bigint }) {
  const [checked, setChecked] = useState(false);
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={a.check}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        I compared the official document with the claimed fee of {usdMillions(fee)}.
      </label>
      {error && (
        <p className={a.problem} role="alert">
          {error}
        </p>
      )}
      <div className={a.actions}>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!checked} loading={busy} onClick={onSubmit}>
          Assert {usdMillions(fee)} on UMA
        </Button>
      </div>
    </>
  );
}
