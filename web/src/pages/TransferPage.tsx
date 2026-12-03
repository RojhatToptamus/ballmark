// One transfer claim: fee, source, the stored official document with its SHA-256, the execution on-chain and
// every decision taken on it.
import { Link, useParams } from "react-router";
import { documentUrl } from "../lib/api";
import { describeFailure } from "../lib/failure";
import { DASH, eurMillions, fixed, fullTime, integer, price } from "../lib/format";
import { useFixing } from "../network/queries";
import { Failure, Skeleton } from "../ui/states";
import { ClaimStatusText, claimLabel } from "./claims";
import s from "./pages.module.css";

const bytes = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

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
            {(c.status === "PROPOSED" || c.status === "UNDER_REVIEW") && (
              <p className={s.lead}>This proposal has no effect on the market until an administrator approves it.</p>
            )}
          </header>

          <section className={s.section} aria-labelledby="claim-facts">
            <h2 id="claim-facts" className={s.sectionTitle}>
              Claim
            </h2>
            <dl className={s.facts}>
              <dt>Fixed fee</dt>
              <dd>
                €{fixed(BigInt(c.feeEur) * 1_000_000n, 0)} <span className={s.muted}>(target mark {price(BigInt(c.feeEur))})</span>
              </dd>
              <dt>Source</dt>
              <dd>{c.source}</dd>
              <dt>Proposed by</dt>
              <dd>{c.proposer}</dd>
              <dt>Proposed at</dt>
              <dd>{fullTime(Date.parse(c.proposedAt))}</dd>
            </dl>
          </section>

          <section className={s.section} aria-labelledby="claim-document">
            <h2 id="claim-document" className={s.sectionTitle}>
              Official document
            </h2>
            <dl className={s.facts}>
              <dt>Stored copy</dt>
              <dd>
                <a href={documentUrl(c.id)} target="_blank" rel="noreferrer">
                  Open the stored document
                </a>{" "}
                <span className={s.muted}>
                  {c.document.contentType}, {bytes(c.document.bytes)}
                </span>
              </dd>
              <dt>SHA-256</dt>
              <dd className={s.mono}>{c.document.sha256}</dd>
              <dt>Original address</dt>
              <dd>
                {c.document.url ? (
                  <a href={c.document.url} target="_blank" rel="noreferrer">
                    {c.document.url}
                  </a>
                ) : (
                  <span className={s.muted}>Uploaded with the proposal</span>
                )}
              </dd>
              <dt>Fetched at</dt>
              <dd>{fullTime(Date.parse(c.document.fetchedAt))}</dd>
            </dl>
          </section>

          {c.execution && (
            <section className={s.section} aria-labelledby="claim-execution">
              <h2 id="claim-execution" className={s.sectionTitle}>
                On-chain execution
              </h2>
              <dl className={s.facts}>
                <dt>Mark before</dt>
                <dd>{c.execution.fromMark ? price(BigInt(c.execution.fromMark)) : DASH}</dd>
                <dt>Started at slot</dt>
                <dd>{c.execution.startedSlot !== null ? integer(c.execution.startedSlot) : DASH}</dd>
                <dt>Finished at slot</dt>
                <dd>{c.execution.finishedSlot !== null ? integer(c.execution.finishedSlot) : DASH}</dd>
                <dt>Oracle updates</dt>
                <dd>{c.execution.steps !== null ? integer(c.execution.steps) : DASH}</dd>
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
