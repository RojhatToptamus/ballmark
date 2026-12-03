// Official transfers (fixing claims), newest first, from GET /fixings, and the form to propose one.
import { useState } from "react";
import { Link } from "react-router";
import { describeFailure } from "../lib/failure";
import { absolute, eurMillions, fullTime } from "../lib/format";
import { useFixings } from "../network/queries";
import { useNow } from "../hooks/useNow";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { Empty, Failure, Skeleton } from "../ui/states";
import t from "../market/table.module.css";
import { ClaimStatusText } from "./claims";
import { ProposeTransferDialog } from "./ProposeTransfer";
import s from "./pages.module.css";

export function TransfersPage() {
  const fixings = useFixings();
  const now = useNow(60_000);
  const [proposing, setProposing] = useState(false);
  const claims = fixings.data ? [...fixings.data].sort((a, b) => b.proposedAt.localeCompare(a.proposedAt)) : null;
  return (
    <div className={s.page}>
      <header className={s.head}>
        <h1 className={s.title}>Official transfers</h1>
        <p className={s.lead}>
          When a club officially discloses a fixed transfer fee, the mark moves to that fee and every open position
          gains or loses the difference. Anyone can propose a transfer with the official document. A proposal has no
          effect until an administrator reviews and approves it.
        </p>
        <div className={`${s.row} ${s.headAction}`}>
          <Button variant="primary" onClick={() => setProposing(true)}>
            Propose a transfer
          </Button>
        </div>
      </header>
      <ProposeTransferDialog open={proposing} onOpenChange={setProposing} />
      {claims ? (
        claims.length === 0 ? (
          <Empty title="No transfers proposed yet">Proposals appear here with their documents and every decision taken on them.</Empty>
        ) : (
          <div className={`${t.scroll} ${s.list}`}>
            <table role="table" className={`${t.table} ${t.stack}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Proposed</th>
                  <th role="columnheader" scope="col">Player</th>
                  <th role="columnheader" scope="col" className={t.num}>Fee</th>
                  <th role="columnheader" scope="col">Source</th>
                  <th role="columnheader" scope="col">Status</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {claims.map((c) => (
                  <tr role="row" key={c.id}>
                    <td role="cell" data-label="Proposed">
                      <time dateTime={c.proposedAt} title={fullTime(Date.parse(c.proposedAt))}>
                        {absolute(Date.parse(c.proposedAt), now)}
                      </time>
                    </td>
                    <td role="cell" data-label="Player">
                      <Link to={`/transfers/${encodeURIComponent(c.id)}`}>{c.player}</Link>
                    </td>
                    <td role="cell" data-label="Fee" className={t.num}>
                      <Num>{eurMillions(BigInt(c.feeEur))}</Num>
                    </td>
                    <td role="cell" data-label="Source">{c.source}</td>
                    <td role="cell" data-label="Status">
                      <ClaimStatusText status={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : fixings.isError ? (
        <Failure title="Transfers unavailable">{describeFailure(fixings.error)}</Failure>
      ) : (
        <Skeleton width="100%" height={120} />
      )}
    </div>
  );
}
