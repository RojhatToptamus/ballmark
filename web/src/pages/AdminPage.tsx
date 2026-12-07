// Operator area: the overview (/admin), a market's page (/admin/markets/:slug) and a proposal's review
// (/admin/proposals/:slug/:id). The operator signs in with the account configured on the guardian; the guardian keeps
// the session in an HttpOnly cookie that this app never reads. Until GET /auth/session confirms a session, every one
// of these routes shows only the sign-in form. The guardian checks the session on every decision; these pages only
// hide actions, which is not a security control.
import type { AuthSession } from "@ballmark/sdk/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { api, ApiFailure } from "../lib/api";
import { describeFailure } from "../lib/failure";
import { Button } from "../ui/Button";
import { PageHeader } from "../ui/PageHeader";
import { Failure, Loading } from "../ui/states";
import a from "./AdminPage.module.css";
import { MarketDetailsPage } from "./operator/MarketDetails";
import { Overview } from "./operator/Overview";
import { ProposalPage } from "./operator/ProposalReview";
import { SESSION_KEY, useSession } from "./operator/session";
import s from "./pages.module.css";

export const AdminPage = () => <OperatorGate><Overview /></OperatorGate>;
export const AdminMarketPage = () => <OperatorGate><MarketDetailsPage /></OperatorGate>;
export const AdminProposalPage = () => <OperatorGate><ProposalPage /></OperatorGate>;

/** The page once a session is open; the sign-in form until then. */
function OperatorGate({ children }: { children: ReactNode }) {
  const session = useSession();
  if (session.data?.signedIn) return children;
  return (
    <div className={s.page}>
      <PageHeader title="Operator" />
      {session.data ? (
        <SignIn />
      ) : session.isError ? (
        <div className={s.section}>
          <Failure title="Operator sign-in unavailable">{describeFailure(session.error)}</Failure>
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
        Operator sign-in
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
            Sign in as operator
          </Button>
        </div>
      </form>
    </section>
  );
}
