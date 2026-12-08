// Official transfers (proposals), newest first, from GET /fixings, and the form to propose one. The market selector and
// the propose button form one control row. Every market's proposals are read, so a change of market shows its list at
// once and nothing moves.
import { useState } from "react";
import { Link } from "react-router";
import { useNow } from "../hooks/useNow";
import { FIXINGS_LIMIT } from "../lib/api";
import { absolute, fullTime, usdFee, usdMillions } from "../lib/format";
import { claimPath } from "../lib/transfer";
import t from "../market/table.module.css";
import { useMarketsFixings } from "../network/queries";
import { Button } from "../ui/Button";
import { Num } from "../ui/Num";
import { MarketSelect, useCurrentMarket } from "../markets/MarketSelect";
import { useMarkets } from "../markets/useMarkets";
import { PageHeader } from "../ui/PageHeader";
import { Empty, Failure, Loading } from "../ui/states";
import { ClaimStatusText } from "./claims";
import { ProposeTransferDialog } from "./ProposeTransfer";
import s from "./pages.module.css";

export function TransfersPage() {
  const current = useCurrentMarket();
  const markets = useMarkets().data;
  const slugs = markets?.map((m) => m.slug) ?? (current ? [current] : []);
  const all = useMarketsFixings(slugs);
  const fixings = current ? all[slugs.indexOf(current)] : undefined;
  const now = useNow(60_000);
  const [proposing, setProposing] = useState(false);
  // Each row links to its claim's page, under the market the list belongs to.
  const claims = current && fixings?.data
    ? [...fixings.data].sort((a, b) => b.proposedAt.localeCompare(a.proposedAt)).map((c) => ({ ...c, path: claimPath(current, c.id) }))
    : null;
  return (
    <div className={s.page}>
      <PageHeader
        title="Transfers"
        meta="Officially disclosed transfer fees. A fee moves the mark only after the operator submits it to UMA and nobody disputes it in time."
      />
      <div className={s.controls}>
        <MarketSelect size="md" />
        <Button variant="primary" onClick={() => setProposing(true)}>
          Propose a transfer
        </Button>
      </div>
      <ProposeTransferDialog open={proposing} onOpenChange={setProposing} />
      {claims ? (
        claims.length === 0 ? (
          <div className={s.panel}>
            <Empty title="No transfers proposed yet" compact>Proposals appear here with their documents and every decision on them.</Empty>
          </div>
        ) : (
          <div className={`${t.scroll} ${s.tablePanel}`}>
            <table role="table" className={`${t.table} ${t.stack} ${t.list}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Player</th>
                  <th role="columnheader" scope="col" className={t.num}>Fee</th>
                  <th role="columnheader" scope="col">Source</th>
                  <th role="columnheader" scope="col" className={s.colDate}>Proposed</th>
                  <th role="columnheader" scope="col" className={s.colStatus}>Status</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {claims.map((c) => {
                  const at = Date.parse(c.proposedAt);
                  const fee = BigInt(c.feeUsd);
                  return (
                    <tr role="row" key={c.id} className={s.linkRow}>
                      <td role="cell" data-label="Player" data-slot="title">
                        {/* The link covers the whole row. */}
                        <Link to={c.path} className={s.rowLink}>
                          {c.player}
                        </Link>
                      </td>
                      <td role="cell" data-label="Fee" data-slot="value" className={t.num} title={usdFee(fee)}>
                        <Num>{usdMillions(fee)}</Num>
                      </td>
                      <td role="cell" data-label="Source" data-slot="detail" className={t.muted}>
                        {c.source}
                      </td>
                      <td role="cell" data-label="Proposed" data-slot="meta">
                        <time dateTime={c.proposedAt} title={fullTime(at)}>
                          {absolute(at, now)}
                        </time>
                      </td>
                      <td role="cell" data-label="Status" data-slot="end">
                        <ClaimStatusText status={c.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {claims.length >= FIXINGS_LIMIT && <p className={t.caption}>The latest {FIXINGS_LIMIT} proposals are shown. Older ones are not listed here.</p>}
          </div>
        )
      ) : fixings?.isError ? (
        <div className={s.panel}>
          <Failure title="Transfers unavailable" error={fixings.error} compact />
        </div>
      ) : (
        <div className={s.panel}>
          <Loading compact />
        </div>
      )}
    </div>
  );
}
