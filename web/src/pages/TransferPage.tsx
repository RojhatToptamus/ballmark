// One transfer claim: fee, source, the stored official document with its SHA-256, the execution on-chain and
// every decision taken on it.
import { Link, useParams } from "react-router";
import { describeFailure } from "../lib/failure";
import { DASH, eurMillions, fixed, fullTime, integer } from "../lib/format";
import { useFixing } from "../network/queries";
import { Eur } from "../ui/Num";
import { ArrowLeft } from "../ui/icons";
import { PageHeader } from "../ui/PageHeader";
import { Failure, Loading } from "../ui/states";
import { ClaimStatusText, claimLabel } from "./claims";
import { DocumentView } from "./DocumentView";
import s from "./pages.module.css";

export function TransferPage() {
  const { id = "" } = useParams();
  const claim = useFixing(id);
  const c = claim.data;

  return (
    <div className={s.page}>
      <Link to="/transfers" className={s.back}>
        <ArrowLeft />
        All transfers
      </Link>
      {!c ? (
        claim.isError ? (
          <Failure title="Transfer unavailable">{describeFailure(claim.error)}</Failure>
        ) : (
          <Loading />
        )
      ) : (
        <>
          <PageHeader
            title={`${c.player}, ${eurMillions(BigInt(c.feeEur))}`}
            meta={
              c.status === "PROPOSED"
                ? "No effect on the market. Only a fee that UMA settles as true moves the mark."
                : c.status === "UNDER_REVIEW"
                  ? c.uma?.disputed
                    ? "Disputed on UMA: the fee waits for UMA's vote. The market trades as usual."
                    : `Asserted on UMA. Anyone can dispute it until ${c.uma ? new Date(c.uma.challengeEndsAt * 1000).toLocaleString() : "the challenge period ends"}. The market trades as usual.`
                  : undefined
            }
            actions={<ClaimStatusText status={c.status} />}
          />

          <section className={s.section} aria-labelledby="claim-facts">
            <h2 id="claim-facts" className={s.sectionTitle}>
              Proposal
            </h2>
            <dl className={s.facts}>
              <div className={s.fact}>
                <dt>Fixed fee</dt>
                <dd>
                  €{fixed(BigInt(c.feeEur) * 1_000_000n, 0)}{" "}
                  <span className={s.muted}>
                    (target mark <Eur value={BigInt(c.feeEur)} />)
                  </span>
                </dd>
              </div>
              <div className={s.fact}>
                <dt>Source</dt>
                <dd>{c.source}</dd>
              </div>
              <div className={s.fact}>
                <dt>Proposed by</dt>
                <dd>{c.proposer}</dd>
              </div>
              <div className={s.fact}>
                <dt>Proposed at</dt>
                <dd>{fullTime(Date.parse(c.proposedAt))}</dd>
              </div>
            </dl>
          </section>

          <section className={s.section} aria-labelledby="claim-document">
            <h2 id="claim-document" className={s.sectionTitle}>
              Official document
            </h2>
            <DocumentView claim={c} />
            <dl className={s.facts}>
              <div className={s.fact}>
                <dt>SHA-256</dt>
                <dd className={s.mono}>{c.document.sha256}</dd>
              </div>
              <div className={s.fact}>
                <dt>Source address</dt>
                <dd>
                  {c.document.url === null ? (
                    <span className={s.muted}>None (uploaded with the proposal)</span>
                  ) : /^https?:\/\//i.test(c.document.url) ? (
                    <a href={c.document.url} target="_blank" rel="noopener noreferrer">
                      {c.document.url}
                    </a>
                  ) : (
                    <span className={s.mono}>{c.document.url}</span>
                  )}
                </dd>
              </div>
              <div className={s.fact}>
                <dt>Fetched at</dt>
                <dd>{fullTime(Date.parse(c.document.fetchedAt))}</dd>
              </div>
            </dl>
          </section>

          {c.execution && (
            <section className={s.section} aria-labelledby="claim-execution">
              <h2 id="claim-execution" className={s.sectionTitle}>
                On-chain execution
              </h2>
              <dl className={s.facts}>
                <div className={s.fact}>
                  <dt>Mark before</dt>
                  <dd>{c.execution.fromMark ? <Eur value={BigInt(c.execution.fromMark)} /> : DASH}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Started at slot</dt>
                  <dd>{c.execution.startedSlot !== null ? integer(c.execution.startedSlot) : DASH}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Finished at slot</dt>
                  <dd>{c.execution.finishedSlot !== null ? integer(c.execution.finishedSlot) : DASH}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Oracle updates</dt>
                  <dd>{c.execution.steps !== null ? integer(c.execution.steps) : DASH}</dd>
                </div>
              </dl>
            </section>
          )}

          <section className={s.section} aria-labelledby="claim-history">
            <h2 id="claim-history" className={s.sectionTitle}>
              History
            </h2>
            <ol className={s.timeline}>
              {c.history.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <time dateTime={h.at}>{fullTime(Date.parse(h.at))}</time>
                  <span>
                    {claimLabel[h.status]} by {h.by}
                    {h.note && <span className={s.muted}>: {h.note}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
