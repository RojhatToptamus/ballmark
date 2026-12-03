// Operator area. Decisions need the deployment's admin token; the operator pastes it here and it stays in this
// tab's sessionStorage. It is never part of the app's code. The guardian checks the token on every decision; this
// page only hides actions, which is not a security control.
import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Link } from "react-router";
import { api, type Decision } from "../lib/api";
import { describeFailure, describeRefusal } from "../lib/failure";
import { changePercentE6, eurMillions, integer, MINUS, percentBps, units } from "../lib/format";
import { carrySteps } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useAuction, useFixings, useMarketState } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Eur, Num } from "../ui/Num";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Failure, Loading, Skeleton } from "../ui/states";
import a from "./AdminPage.module.css";
import { ClaimStatusText } from "./claims";
import { DocumentView } from "./DocumentView";
import s from "./pages.module.css";

const TOKEN_KEY = "ballmark.adminToken";
const NAME_KEY = "ballmark.adminName";

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Without sessionStorage the value lasts for this page only.
  }
}

/** After a decision or the opening, the market and the claims are read again. */
function useAfterDecision() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ["fixings", "state", "events", "auction"]) void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

export function AdminPage() {
  const [token, setToken] = useState<string | null>(() => readSession(TOKEN_KEY));
  const [name, setName] = useState(() => readSession(NAME_KEY) ?? "");
  const [draft, setDraft] = useState("");
  const fixings = useFixings();
  const marketState = useMarketState();
  const phase = marketState.data?.phase;

  const save = (e: FormEvent) => {
    e.preventDefault();
    const value = draft.trim();
    if (!value) return;
    writeSession(TOKEN_KEY, value);
    setToken(value);
    setDraft("");
  };
  const forget = () => {
    writeSession(TOKEN_KEY, null);
    setToken(null);
  };
  const nameField = (
    <div className={s.form}>
      <label htmlFor="admin-name" className={s.label}>
        Your name
      </label>
      <input
        id="admin-name"
        className={s.input}
        autoComplete="name"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          writeSession(NAME_KEY, e.target.value);
        }}
      />
    </div>
  );

  const pending = fixings.data?.filter((c) => c.status === "PROPOSED" || c.status === "UNDER_REVIEW") ?? null;

  return (
    <div className={s.page}>
      <PageHeader title="Operator" meta="Review transfer proposals and open the market." />

      <section className={s.section} aria-labelledby="token-title">
        <h2 id="token-title" className={s.sectionTitle}>
          Admin token
        </h2>
        {token ? (
          <>
            <div className={s.row}>
              <span>Token set for this tab.</span>
              <Button size="sm" onClick={forget}>
                Forget token
              </Button>
            </div>
            {nameField}
          </>
        ) : (
          <form className={a.fields} onSubmit={save}>
            <div className={s.form}>
              <input aria-labelledby="token-title" aria-describedby="token-note" className={s.input} type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <p id="token-note" className={a.hint}>
                Kept in this tab and sent with each decision.
              </p>
            </div>
            {nameField}
            <div className={s.row}>
              <Button type="submit" variant="primary" disabled={!draft.trim()} aria-describedby="token-reason">
                Use token
              </Button>
              {!draft.trim() && (
                <span id="token-reason" className={a.hint}>
                  Enter the admin token first.
                </span>
              )}
            </div>
          </form>
        )}
      </section>

      {/* The opening section exists only before the opening. Both sections render once the phase is known, so the
          proposals do not move down when it arrives. */}
      {!marketState.data && !marketState.isFetched ? (
        <div className={s.section}>
          <Loading />
        </div>
      ) : (
        <>
      {phase === "PRE_OPENING" && <Opening token={token} />}

      <section className={s.section} aria-labelledby="pending-title">
        <h2 id="pending-title" className={s.sectionTitle}>
          Proposals waiting for a decision
        </h2>
        {pending ? (
          pending.length === 0 ? (
            <Empty title="Nothing to review">New proposals appear here.</Empty>
          ) : (
            pending.map((c) => <ClaimReview key={c.id} claim={c} token={token} by={name.trim()} />)
          )
        ) : fixings.isError ? (
          <Failure title="Proposals unavailable">{describeFailure(fixings.error)}</Failure>
        ) : (
          <Loading />
        )}
      </section>
        </>
      )}
    </div>
  );
}

/**
 * One pending claim, in this order: title, status, the facts beside the stored document, the note, the decisions
 * its status allows. Every decision opens a confirmation that says what it does.
 */
function ClaimReview({ claim: c, token, by }: { claim: TransferClaimView; token: string | null; by: string }) {
  const { config } = useNetwork();
  const state = useMarketState().data;
  const others = useFixings().data?.find((x) => x.id !== c.id && (x.status === "UNDER_REVIEW" || x.status === "APPROVED" || x.status === "CARRYING"));
  const after = useAfterDecision();
  const id = useId();
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState<Decision | null>(null);
  const decide = useMutation<TransferClaimView, unknown, Decision>({
    mutationFn: (d) => api.decide(c.id, d, token!, { by: by || undefined, note: note.trim() || undefined }),
    onSuccess: () => {
      setNote("");
      setConfirming(null);
      after();
    },
  });

  const fee = BigInt(c.feeEur);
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
      <h3 id={`${id}-title`} className={a.claimTitle}>
        <Link to={`/transfers/${encodeURIComponent(c.id)}`}>
          {c.player}, {eurMillions(fee)}
        </Link>
      </h3>
      <ClaimStatusText status={c.status} />
      <div className={a.body}>
        <dl className={s.facts}>
          <Fact label="Target mark (fee)">
            <Eur value={fee} />
          </Fact>
          <Fact label="Current mark">{mark !== null ? <Eur value={mark} /> : <Skeleton width="7ch" />}</Fact>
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

      {c.status === "PROPOSED" && others && (
        <p className={a.hint}>Another claim is {others.status === "UNDER_REVIEW" ? "under review" : "in progress"}. One claim at a time can be under review.</p>
      )}
      <div className={a.decisions}>
        {c.status === "PROPOSED" && (
          <Button variant="primary" disabled={!token || busy || !!others} onClick={() => open("review")}>
            Start review
          </Button>
        )}
        {c.status === "UNDER_REVIEW" && (
          <Button variant="primary" disabled={!token || busy} onClick={() => open("approve")}>
            Approve
          </Button>
        )}
        <Button variant="short" disabled={!token || busy} onClick={() => open("reject")}>
          Reject
        </Button>
      </div>
      {!token && <p className={a.hint}>Enter the admin token to decide.</p>}

      <Dialog
        open={confirming === "review"}
        onOpenChange={close}
        title="Start the review?"
        description="Starting the review turns new positions off on-chain until this claim is approved or rejected. Closing and withdrawing free collateral still work."
      >
        <Confirm busy={busy} error={error} onCancel={() => close(false)} onConfirm={() => decide.mutate("review")} label="Start review" />
      </Dialog>
      <Dialog
        open={confirming === "reject"}
        onOpenChange={close}
        title="Reject this proposal?"
        description="A rejected proposal is final: it cannot be reviewed or approved again. If it was under review, new positions turn on again."
      >
        <Confirm busy={busy} error={error} onCancel={() => close(false)} onConfirm={() => decide.mutate("reject")} label="Reject" variant="short" />
      </Dialog>
      <Dialog
        open={confirming === "approve"}
        onOpenChange={close}
        title="Approve this transfer?"
        description="Approval cannot be undone. The guardian, the operator's service that runs the oracle, then moves the mark to the fee in steps, and every open position is re-priced in place."
      >
        {mark !== null && bps !== undefined && (
          <ApproveSummary fee={fee} mark={mark} maxMoveBps={bps} oi={state ? { long: BigInt(state.oiLong), short: BigInt(state.oiShort) } : null} />
        )}
        <ApproveConfirm busy={busy} error={error} onCancel={() => close(false)} onApprove={() => decide.mutate("approve")} fee={fee} />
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

function ApproveSummary({ fee, mark, maxMoveBps, oi }: { fee: bigint; mark: bigint; maxMoveBps: number; oi: { long: bigint; short: bigint } | null }) {
  const steps = carrySteps(mark, fee, maxMoveBps);
  const up = fee > mark;
  return (
    <>
      <dl className={a.summary}>
        <dt>Target mark (fee)</dt>
        <dd>
          <Eur value={fee} />
        </dd>
        <dt>Current mark</dt>
        <dd>
          <Eur value={mark} />
        </dd>
        <dt>Move</dt>
        <dd>
          {up ? "+" : fee < mark ? MINUS : ""}
          <Eur value={up ? fee - mark : mark - fee} /> (<Num>{changePercentE6(((fee - mark) * 1_000_000n) / mark)}</Num>)
        </dd>
        <dt>Oracle updates</dt>
        <dd>
          {steps === null ? (
            "Too many to count"
          ) : (
            <>
              <Num>{integer(steps)}</Num> {steps === 1 ? "step" : "steps"} of up to <Num>{percentBps(maxMoveBps)}</Num>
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
        {up ? "Short" : "Long"} positions lose as the mark moves. Those that fall below half their maintenance margin are liquidated. {up ? "Long" : "Short"}{" "}
        positions gain, but they can be reduced by auto-deleveraging and paid less than the full move, because profit is paid only from the
        other side's collateral.
      </p>
    </>
  );
}

function ApproveConfirm({ busy, error, onCancel, onApprove, fee }: { busy: boolean; error: string | null; onCancel: () => void; onApprove: () => void; fee: bigint }) {
  const [checked, setChecked] = useState(false);
  const id = useId();
  return (
    <>
      <label htmlFor={id} className={a.check}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        I compared the official document with the claimed fee of {eurMillions(fee)}.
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
        <Button variant="primary" disabled={!checked} loading={busy} onClick={onApprove}>
          Approve and move the mark to {eurMillions(fee)}
        </Button>
      </div>
    </>
  );
}

/** The opening auction's indicative result and the action that opens the market at that price. */
function Opening({ token }: { token: string | null }) {
  const auction = useAuction();
  const after = useAfterDecision();
  const [confirming, setConfirming] = useState(false);
  const open = useMutation({
    mutationFn: () => api.openMarket(token!),
    onSuccess: () => {
      setConfirming(false);
      after();
    },
  });
  const x = auction.data;
  const priceE6 = x?.indicativePrice ? BigInt(x.indicativePrice) : null;

  return (
    <section className={s.section} aria-labelledby="opening-title">
      <h2 id="opening-title" className={s.sectionTitle}>
        Opening auction
      </h2>
      {x ? (
        <>
          <dl className={s.facts}>
            <Fact label="Indicative price">{priceE6 !== null ? <Eur value={priceE6} /> : "Bids and asks do not cross yet"}</Fact>
            <Fact label="Matched at that price">
              <Num>{units(BigInt(x.matchedQty), "floor")}</Num> units
            </Fact>
            <Fact label="Bids and asks">
              <Num>{units(BigInt(x.bidQty), "floor")}</Num> and <Num>{units(BigInt(x.askQty), "floor")}</Num> units
            </Fact>
          </dl>
          <div className={s.row}>
            <Button variant="primary" disabled={!token || priceE6 === null} onClick={() => setConfirming(true)}>
              {priceE6 !== null ? `Open the market at ${eurMillions(priceE6)}` : "Open the market"}
            </Button>
          </div>
          {!token && <p className={a.hint}>Enter the admin token to open the market.</p>}
        </>
      ) : auction.isError ? (
        <Failure title="Auction unavailable">{describeFailure(auction.error)}</Failure>
      ) : (
        <Loading />
      )}
      <Dialog
        open={confirming}
        onOpenChange={(o) => !open.isPending && setConfirming(o)}
        title="Open the market?"
        description="Opening sets the mark to the auction price and cannot be undone. Auction orders are not filled automatically: traders take the orders within the trade band after the opening."
      >
        {priceE6 !== null && (
          <p className={a.warning}>
            The mark becomes <Eur value={priceE6} />. If the books change first, the guardian (the operator's service) opens at the clearing price at that moment.
          </p>
        )}
        {open.isError && (
          <p className={a.problem} role="alert">
            {describeRefusal(open.error)}
          </p>
        )}
        <div className={a.actions}>
          <Button variant="secondary" onClick={() => setConfirming(false)} disabled={open.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={open.isPending} onClick={() => open.mutate()}>
            Open the market
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
