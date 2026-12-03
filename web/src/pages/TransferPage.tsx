// One transfer claim: fee, source, the stored official document with its SHA-256, the execution on-chain and
// every decision taken on it.
import { Link, useParams } from "react-router";
import { describeFailure } from "../lib/failure";
import { DASH, eurMillions, fixed, fullTime, integer } from "../lib/format";
import { useFixing } from "../network/queries";
import { Eur } from "../ui/Num";
import { Failure, Skeleton } from "../ui/states";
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
        All transfers
      </Link>
      {!c ? (
        claim.isError ? (
          <Failure title="Transfer unavailable">{describeFailure(claim.error)}</Failure>
        ) : (
          <Skeleton width={320} height={32} />
        )
      ) : (
        <>
          <header className={s.head}>
            <h1 className={s.title}>
              {c.player}, {eurMillions(BigInt(c.feeEur))}
            </h1>
            <p className={s.lead}>
              <ClaimStatusText status={c.status} />
            </p>
            {c.status === "PROPOSED" && <p className={s.lead}>This proposal has no effect on the market until an administrator reviews and approves it.</p>}
            {c.status === "UNDER_REVIEW" && (
              <p className={s.lead}>
                Under review: new positions are off on-chain until an administrator approves or rejects it. The mark moves only after approval.
              </p>
            )}
          </header>

          <section className={s.section} aria-labelledby="claim-facts">
            <h2 id="claim-facts" className={s.sectionTitle}>
              Claim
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
                <dt>Address given by the proposer</dt>
                <dd>
                  {c.document.url === null ? (
                    <span className={s.muted}>None: the document was uploaded with the proposal</span>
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
