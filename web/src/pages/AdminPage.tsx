// Operator area. The operator signs in with the account configured on the guardian; the guardian keeps the session
// in an HttpOnly cookie that this app never reads. Until GET /auth/session confirms a session, the page shows only the
// sign-in form. The guardian checks the session on every decision; this page only hides actions, which is not a
// security control.
import type { AuthSession, TransferClaimView } from "@ballmark/sdk/api-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Link } from "react-router";
import { api, ApiFailure, type Decision } from "../lib/api";
import { describeFailure, describeRefusal } from "../lib/failure";
import { changePercentE6, usdMillions, fullTime, integer, MINUS, percentBps, units } from "../lib/format";
import { carrySteps } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useAuction, useFixings, useMarketState } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Price, Num } from "../ui/Num";
import { MarketSelect } from "../markets/MarketSelect";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Failure, Loading, Skeleton } from "../ui/states";
import a from "./AdminPage.module.css";
import { ClaimStatusText } from "./claims";
import { DemoTransfersSection } from "./DemoTransfersSection";
import { DocumentView } from "./DocumentView";
import { AgentsSection } from "./agents/AgentsSection";
import s from "./pages.module.css";

const SESSION_KEY = ["auth-session"];

function useSession() {
  return useQuery<AuthSession, ApiFailure>({ queryKey: SESSION_KEY, queryFn: ({ signal }) => api.session(signal), retry: false, refetchOnWindowFocus: true });
}

/** After a decision or the opening, the market and the claims are read again. A 401 means the session ended:
 *  the session is read again, and the page goes back to the sign-in form. */
function useAfterDecision() {
  const queryClient = useQueryClient();
  return {
    done: () => {
      for (const key of ["fixings", "state", "events", "auction"]) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    failed: (e: unknown) => {
      if (e instanceof ApiFailure && e.status === 401) void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
    },
  };
}

export function AdminPage() {
  const session = useSession();
  if (session.data?.signedIn) return <OperatorView />;
  return (
    <div className={s.page}>
      <PageHeader title="Operator" />
      {session.data ? (
        <SignIn />
      ) : session.isError ? (
        <div className={s.section}>
          <Failure title="Sign-in unavailable">{describeFailure(session.error)}</Failure>
        </div>
      ) : (
        <div className={s.section}>
          <Loading />
        </div>
      )}
    </div>
  );
}

/** The wait of a refused sign-in, in words: minutes, or seconds under one minute. */
function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

function signInError(e: unknown): string {
  if (e instanceof ApiFailure && e.status === 401) return "Wrong username or password.";
  if (e instanceof ApiFailure && e.status === 429) return `Too many attempts. Try again in ${waitText(e.retryAfterSeconds ?? 900)}.`;
  return describeFailure(e);
}

function SignIn() {
  const queryClient = useQueryClient();
  const id = useId();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation<AuthSession, unknown, void>({
    mutationFn: () => api.login(username.trim(), password),
    onSuccess: (session) => {
      setPassword("");
      queryClient.setQueryData(SESSION_KEY, session);
    },
    onError: () => setPassword(""),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (username.trim() && password) login.mutate();
  };
  return (
    <section className={s.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>
        Sign in
      </h2>
      <form className={a.fields} onSubmit={submit}>
        <div className={s.form}>
          <label htmlFor={`${id}-user`} className={s.label}>
            Username
          </label>
          <input id={`${id}-user`} className={s.input} autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className={s.form}>
          <label htmlFor={`${id}-password`} className={s.label}>
            Password
          </label>
          <input id={`${id}-password`} className={s.input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {login.isError && (
          <p className={a.problem} role="alert">
            {signInError(login.error)}
          </p>
        )}
        <div className={s.row}>
          <Button type="submit" variant="primary" loading={login.isPending} disabled={!username.trim() || !password}>
            Sign in
          </Button>
        </div>
      </form>
    </section>
  );
}

function OperatorView() {
  const queryClient = useQueryClient();
  const fixings = useFixings();
  const marketState = useMarketState();
  const phase = marketState.data?.phase;
  const logout = useMutation({
    mutationFn: () => api.logout(),
    onSettled: () => queryClient.setQueryData<AuthSession>(SESSION_KEY, { signedIn: false }),
  });

  const pending = fixings.data?.filter((c) => c.status === "PROPOSED" || c.status === "UNDER_REVIEW") ?? null; // on UMA: shown, nothing to decide

  return (
    <div className={s.page}>
      <PageHeader
        title="Operator"
        meta="Review transfer proposals, open or retire the selected market and control the operator's agents."
        actions={
          <>
            <MarketSelect />
            <Button size="sm" loading={logout.isPending} onClick={() => logout.mutate()}>
              Sign out
            </Button>
          </>
        }
      />

      {/* The opening section exists only before the opening. Both sections render once the phase is known, so the
          proposals do not move down when it arrives. */}
      {!marketState.data && !marketState.isFetched ? (
        <div className={s.section}>
          <Loading />
        </div>
      ) : (
        <>
          {phase === "PRE_OPENING" && <Opening />}

          <section className={s.section} aria-labelledby="pending-title">
            <h2 id="pending-title" className={s.sectionTitle}>
              Proposals waiting for a decision
            </h2>
            {pending ? (
              pending.length === 0 ? (
                <Empty title="Nothing to review">New proposals appear here.</Empty>
              ) : (
                pending.map((c) => <ClaimReview key={c.id} claim={c} />)
              )
            ) : fixings.isError ? (
              <Failure title="Proposals unavailable">{describeFailure(fixings.error)}</Failure>
            ) : (
              <Loading />
            )}
          </section>

          <DemoTransfersSection />

          {(phase === "PRE_OPENING" || phase === "OPEN") && <Retire />}

          <AgentsSection />
        </>
      )}
    </div>
  );
}

/**
 * One pending claim, in this order: title, status, the facts beside the stored document, the note, the decisions
 * its status allows. Every decision opens a confirmation that says what it does.
 */
function ClaimReview({ claim: c }: { claim: TransferClaimView }) {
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
      <h3 id={`${id}-title`} className={a.claimTitle}>
        <Link to={`/transfers/${encodeURIComponent(c.id)}`}>
          {c.player}, {usdMillions(fee)}
        </Link>
      </h3>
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

/** The opening auction's indicative result and the action that opens the market at that price. */
function Opening() {
  const { market } = useNetwork();
  const auction = useAuction();
  const state = useMarketState().data;
  const after = useAfterDecision();
  const [confirming, setConfirming] = useState<null | "auction" | "mark">(null);
  const open = useMutation({
    mutationFn: (atMark: boolean) => api.openMarket(market, atMark),
    onSuccess: () => {
      setConfirming(null);
      after.done();
    },
    onError: after.failed,
  });
  const x = auction.data;
  const priceE6 = x?.indicativePrice ? BigInt(x.indicativePrice) : null;
  // Without crossing orders the operator can open at the current mark: the listing price of a new market, or the
  // last mark after a deficit reset.
  const markE6 = state && state.phase === "PRE_OPENING" && x?.atMarkAllowed ? BigInt(state.markPrice) : null;
  const target = confirming === "mark" ? markE6 : priceE6;

  return (
    <section className={s.section} aria-labelledby="opening-title">
      <h2 id="opening-title" className={s.sectionTitle}>
        Opening auction
      </h2>
      {x ? (
        <>
          <dl className={s.facts}>
            <Fact label="Indicative price">{priceE6 !== null ? <Price value={priceE6} /> : "Bids and asks do not cross yet"}</Fact>
            <Fact label="Matched at that price">
              <Num>{units(BigInt(x.matchedQty), "floor")}</Num> units
            </Fact>
            <Fact label="Bids and asks">
              <Num>{units(BigInt(x.bidQty), "floor")}</Num> and <Num>{units(BigInt(x.askQty), "floor")}</Num> units
            </Fact>
          </dl>
          <div className={s.row}>
            <Button variant="primary" disabled={priceE6 === null} onClick={() => setConfirming("auction")}>
              {priceE6 !== null ? `Open the market at ${usdMillions(priceE6)}` : "Open the market"}
            </Button>
            {priceE6 === null && markE6 !== null && (
              <Button variant="secondary" onClick={() => setConfirming("mark")}>
                {`Open at the current mark, ${usdMillions(markE6)}`}
              </Button>
            )}
          </div>
        </>
      ) : auction.isError ? (
        <Failure title="Auction unavailable">{describeFailure(auction.error)}</Failure>
      ) : (
        <Loading />
      )}
      <Dialog
        open={confirming !== null}
        onOpenChange={(o) => !open.isPending && !o && setConfirming(null)}
        title="Open the market?"
        description={
          confirming === "mark"
            ? "No resting orders cross. Opening at the current mark keeps the price as it is and allows new positions. It cannot be undone."
            : "Opening sets the mark to the auction price and cannot be undone. Auction orders are not filled automatically: traders take the orders within the trade band after the opening."
        }
      >
        {target !== null && (
          <p className={a.warning}>
            The mark {confirming === "mark" ? "stays at" : "becomes"} <Price value={target} />.
            {confirming === "auction" && " If the books change first, the guardian (the operator's service) opens at the clearing price at that moment."}
          </p>
        )}
        {open.isError && (
          <p className={a.problem} role="alert">
            {describeRefusal(open.error)}
          </p>
        )}
        <div className={a.actions}>
          <Button variant="secondary" onClick={() => setConfirming(null)} disabled={open.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={open.isPending} onClick={() => open.mutate(confirming === "mark")}>
            Open the market
          </Button>
        </div>
      </Dialog>
    </section>
  );
}

/** Retires the selected test market (fictional players only; the guardian refuses others): new positions stop for
 *  good and the market leaves the list. No position is closed by it. */
function Retire() {
  const { market, config } = useNetwork();
  const after = useAfterDecision();
  const [confirming, setConfirming] = useState(false);
  const retire = useMutation({
    mutationFn: () => api.retireMarket(market),
    onSuccess: () => {
      setConfirming(false);
      after.done();
    },
    onError: after.failed,
  });
  const c = config.data;
  if (!c?.market.player.fictional) return null;
  return (
    <section className={s.section} aria-labelledby="retire-title">
      <h2 id="retire-title" className={s.sectionTitle}>
        Retire this test market
      </h2>
      <p className={a.hint}>For a test market that is replaced. It leaves the markets list and takes no new positions. Open positions stay with their holders, who can close them and withdraw.</p>
      <div className={s.row}>
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          Retire {c.market.player.name} ({c.market.slug})
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={(o) => !retire.isPending && !o && setConfirming(false)}
        title={`Retire ${c.market.player.name} (${c.market.slug})?`}
        description="New positions stop for good and the market leaves the markets list. No position is closed: holders close their own and withdraw their collateral, and the guardian keeps the oracle fresh. The operator's agents cancel their quotes; an agent that holds a position rests one reduce-only order at the mark, so that holders on the other side can close. This cannot be undone."
      >
        <Confirm busy={retire.isPending} error={retire.isError ? describeRefusal(retire.error) : null} onCancel={() => setConfirming(false)} onConfirm={() => retire.mutate()} label="Retire the market" variant="short" />
      </Dialog>
    </section>
  );
}
