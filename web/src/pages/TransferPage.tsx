// One transfer claim: where it stands on its way from UMA through Wormhole to the mark, fee, source, the stored
// official document with its SHA-256, the assertion on UMA, the execution on-chain and every step taken on it. The
// address names the claim's market (/markets/:slug/transfers/:id): the page selects that market for the whole app, as
// the market's own page does, so a direct link shows the claim to any visitor.
import { Link, useParams } from "react-router";
import { ApiFailure } from "../lib/api";
import { DASH, fullTime, integer, shortAddress, usdFee, usdMillions } from "../lib/format";
import { lifecycle, stageSummary, type StepState } from "../lib/transfer";
import { useNow } from "../hooks/useNow";
import { useRouteMarket } from "../markets/routeMarket";
import { useNetwork } from "../network/NetworkProvider";
import { Tag, type TagTone } from "../ui/Tag";
import { useFixing } from "../network/queries";
import { Price } from "../ui/Num";
import { ArrowLeft } from "../ui/icons";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Failure, Loading } from "../ui/states";
import { ClaimStatusText, claimLabel } from "./claims";
import { DocumentView } from "./DocumentView";
import s from "./pages.module.css";

export function TransferPage() {
  const { slug = "", id = "" } = useParams();
  const route = useRouteMarket(slug);
  const claim = useFixing(id, route.ready);
  const c = route.ready ? claim.data : undefined;
  const now = useNow(1_000);
  const oracle = useNetwork().config.data?.oracle;
  // Links to Sepolia's explorer only where the fees really come from Sepolia (a local run forks it)
  const sepolia = useNetwork().config.data?.cluster === "devnet" && oracle?.emitterChain === 10002;

  return (
    <div className={s.page}>
      <Link to="/transfers" className={s.back}>
        <ArrowLeft />
        All transfers
      </Link>
      {!c ? (
        route.missing ? (
          <div className={s.panel}>
            <Empty title="Market not found" compact>There is no market {slug}.</Empty>
          </div>
        ) : claim.error instanceof ApiFailure && claim.error.status === 404 ? (
          <div className={s.panel}>
            <Empty title="Transfer not found" compact>This market has no transfer {id}.</Empty>
          </div>
        ) : claim.isError || (route.markets.isError && !route.markets.data) ? (
          <div className={s.panel}>
            <Failure title="Transfer unavailable" error={claim.error ?? route.markets.error} compact />
          </div>
        ) : (
          <div className={s.panel}>
            <Loading compact />
          </div>
        )
      ) : (
        <>
          <PageHeader
            title={`${c.player}, ${usdMillions(BigInt(c.feeUsd))}`}
            meta={stageSummary(c, now).text}
            actions={<ClaimStatusText status={c.status} />}
          />

          <section className={s.section} aria-labelledby="claim-lifecycle">
            <h2 id="claim-lifecycle" className={s.sectionTitle}>
              {stageSummary(c, now).title}
            </h2>
            <ol className={s.timeline} aria-label="Way of the fee from UMA to the mark">
              {lifecycle(c, now).map((step) => (
                <li key={step.key}>
                  <span>{step.atMs !== null && step.state !== "next" && step.state !== "skipped" ? <time dateTime={new Date(step.atMs).toISOString()}>{fullTime(step.atMs)}</time> : DASH}</span>
                  <span>
                    {step.label} <Tag tone={STEP_TONE[step.state]}>{STEP_LABEL[step.state]}</Tag>
                    {step.note && <span className={s.muted}> {step.note}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className={s.section} aria-labelledby="claim-facts">
            <h2 id="claim-facts" className={s.sectionTitle}>
              Proposal
            </h2>
            <dl className={s.facts}>
              <div className={s.fact}>
                <dt>Fixed fee</dt>
                <dd>
                  {usdFee(BigInt(c.feeUsd))}{" "}
                  <span className={s.muted}>
                    (target mark <Price value={BigInt(c.feeUsd)} />)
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

          {c.uma && (
            <section className={s.section} aria-labelledby="claim-uma">
              <h2 id="claim-uma" className={s.sectionTitle}>
                Assertion on UMA
              </h2>
              <dl className={s.facts}>
                <div className={s.fact}>
                  <dt>Assertion</dt>
                  <dd className={s.mono}>{c.uma.assertionId}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Asserted by</dt>
                  <dd className={s.mono}>{c.uma.asserter}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Assertion transaction</dt>
                  <dd>
                    {sepolia ? (
                      <a href={`https://sepolia.etherscan.io/tx/${c.uma.txHash}`} target="_blank" rel="noopener noreferrer">
                        {shortAddress(c.uma.txHash)} on Sepolia
                      </a>
                    ) : (
                      <span className={s.mono}>{c.uma.txHash}</span>
                    )}
                  </dd>
                </div>
                <div className={s.fact}>
                  <dt>Challenge period ends</dt>
                  <dd>{fullTime(c.uma.challengeEndsAt * 1000)}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Disputed</dt>
                  <dd>{c.uma.disputed ? "Yes, UMA's vote decides" : "No"}</dd>
                </div>
                <div className={s.fact}>
                  <dt>Wormhole message</dt>
                  <dd>{c.uma.wormholeSequence === null ? DASH : `Sequence ${c.uma.wormholeSequence}${c.uma.delivered ? ", delivered to Solana" : ""}`}</dd>
                </div>
                {oracle && (
                  <div className={s.fact}>
                    <dt>Contract</dt>
                    <dd>
                      {sepolia ? (
                        <a href={`https://sepolia.etherscan.io/address/${oracle.transferFeeOracle}`} target="_blank" rel="noopener noreferrer">
                          TransferFeeOracle {shortAddress(oracle.transferFeeOracle)}
                        </a>
                      ) : (
                        <span className={s.mono}>{oracle.transferFeeOracle}</span>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          {c.execution && (
            <section className={s.section} aria-labelledby="claim-execution">
              <h2 id="claim-execution" className={s.sectionTitle}>
                On-chain execution
              </h2>
              <dl className={s.facts}>
                <div className={s.fact}>
                  <dt>Mark before</dt>
                  <dd>{c.execution.fromMark ? <Price value={BigInt(c.execution.fromMark)} /> : DASH}</dd>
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

const STEP_LABEL: Record<StepState, string> = { done: "Done", current: "Now", next: "Next", failed: "Stopped", skipped: "Not reached" };
const STEP_TONE: Record<StepState, TagTone> = { done: "neutral", current: "warning", next: "neutral", failed: "negative", skipped: "neutral" };
