// Operator area. Decisions need the deployment's admin token; the operator pastes it here and it stays in this
// tab's sessionStorage. It is never part of the app's code.
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { describeFailure } from "../lib/failure";
import { eurMillions } from "../lib/format";
import { useFixings } from "../network/queries";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { Empty, Failure, Skeleton } from "../ui/states";
import t from "../market/table.module.css";
import { ClaimStatusText } from "./claims";
import s from "./pages.module.css";

const KEY = "ballmark.adminToken";

function readToken(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function AdminPage() {
  const [token, setToken] = useState<string | null>(readToken);
  const [draft, setDraft] = useState("");
  const fixings = useFixings();

  const save = (e: FormEvent) => {
    e.preventDefault();
    const value = draft.trim();
    if (!value) return;
    try {
      sessionStorage.setItem(KEY, value);
    } catch {
      // Without sessionStorage the token lasts for this page only.
    }
    setToken(value);
    setDraft("");
  };
  const forget = () => {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
    setToken(null);
  };

  const pending = fixings.data?.filter((c) => c.status === "PROPOSED" || c.status === "UNDER_REVIEW") ?? null;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>Operator</h1>
        <p className={s.lead}>
          Review transfer proposals and open the market. These actions need the admin token of this deployment. The
          token is kept in this browser tab only and sent with each decision.
        </p>
      </header>

      <section className={s.section} aria-labelledby="token-title">
        <h2 id="token-title" className={s.sectionTitle}>
          Admin token
        </h2>
        {token ? (
          <div className={s.row}>
            <span>Token set for this tab.</span>
            <Button size="sm" onClick={forget}>
              Forget token
            </Button>
          </div>
        ) : (
          <form className={s.form} onSubmit={save}>
            <label htmlFor="admin-token" className={s.label}>
              Admin token
            </label>
            <input id="admin-token" className={s.input} type="password" autoComplete="off" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className={s.row}>
              <Button type="submit" variant="primary" disabled={!draft.trim()}>
                Use token
              </Button>
            </div>
          </form>
        )}
      </section>

      <section className={s.section} aria-labelledby="pending-title">
        <h2 id="pending-title" className={s.sectionTitle}>
          Proposals waiting for a decision
        </h2>
        {pending ? (
          pending.length === 0 ? (
            <Empty title="Nothing to review">New proposals appear here.</Empty>
          ) : (
            <div className={`${t.scroll} ${s.list}`}>
              <table className={t.table}>
                <thead>
                  <tr>
                    <th scope="col">Player</th>
                    <th scope="col" className={t.num}>Fee</th>
                    <th scope="col">Source</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pending.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/transfers/${encodeURIComponent(c.id)}`}>{c.player}</Link>
                      </td>
                      <td className={t.num}>
                        <Num>{eurMillions(BigInt(c.feeEur))}</Num>
                      </td>
                      <td>{c.source}</td>
                      <td>
                        <ClaimStatusText status={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : fixings.isError ? (
          <Failure title="Proposals unavailable">{describeFailure(fixings.error)}</Failure>
        ) : (
          <Skeleton width="100%" height={80} />
        )}
      </section>
    </div>
  );
}
