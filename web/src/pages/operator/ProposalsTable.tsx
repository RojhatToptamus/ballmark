// Every transfer proposal of every market in one table, newest first: each market's GET /m/<slug>/fixings, merged.
// Filters by market, status and time live in the address (?market=&status=&time=), so a filtered list can be linked.
// The default shows every active proposal of any age, so a proposal that waits for a decision is never hidden.
import type { ClaimStatus, MarketSummary, TransferClaimView } from "@ballmark/sdk/api-types";
import { Link, useSearchParams } from "react-router";
import { useNow } from "../../hooks/useNow";
import { Avatar } from "../../identity/Avatar";
import { FIXINGS_LIMIT } from "../../lib/api";
import { describeFailure } from "../../lib/failure";
import { absolute, changePercentE6, fullTime, usdFee, usdMillions } from "../../lib/format";
import t from "../../market/table.module.css";
import c from "../../markets/MarketCard.module.css";
import { useMarkets } from "../../markets/useMarkets";
import { useMarketsFixings } from "../../network/queries";
import { Button } from "../../ui/Button";
import { Dropdown } from "../../ui/Dropdown";
import { Num } from "../../ui/Num";
import { Empty, Failure, Loading } from "../../ui/states";
import { ClaimStatusText } from "../claims";
import s from "../pages.module.css";
import o from "./Operator.module.css";

const ACTIVE: ClaimStatus[] = ["PROPOSED", "UNDER_REVIEW", "APPROVED", "CARRYING"];

const STATUS = {
  active: { label: "Active", statuses: ACTIVE },
  waiting: { label: "Waiting for a decision", statuses: ["PROPOSED"] },
  uma: { label: "On UMA or moving", statuses: ["UNDER_REVIEW", "APPROVED", "CARRYING"] },
  applied: { label: "Applied", statuses: ["DONE"] },
  rejected: { label: "Rejected", statuses: ["REJECTED"] },
  all: { label: "All", statuses: [...ACTIVE, "DONE", "REJECTED"] },
} satisfies Record<string, { label: string; statuses: ClaimStatus[] }>;
type StatusKey = keyof typeof STATUS;

const TIME = {
  all: { label: "Any time", seconds: null },
  day: { label: "Last 24 hours", seconds: 86_400 },
  week: { label: "Last 7 days", seconds: 7 * 86_400 },
  month: { label: "Last 30 days", seconds: 30 * 86_400 },
} satisfies Record<string, { label: string; seconds: number | null }>;
type TimeKey = keyof typeof TIME;

const DEFAULTS = { market: "all", status: "active", time: "all" } as const;

const pick = <K extends string>(options: Record<K, unknown>, value: string | null, fallback: K): K => (value !== null && value in options ? (value as K) : fallback);

interface Row { m: MarketSummary; c: TransferClaimView }

export function ProposalsTable() {
  const [params, setParams] = useSearchParams();
  const markets = useMarkets();
  const list = markets.data ?? [];
  const queries = useMarketsFixings(list.map((m) => m.slug));
  const now = useNow(60_000);

  const market = list.some((m) => m.slug === params.get("market")) ? params.get("market")! : DEFAULTS.market;
  const status = pick<StatusKey>(STATUS, params.get("status"), DEFAULTS.status);
  const time = pick<TimeKey>(TIME, params.get("time"), DEFAULTS.time);
  const filtered = market !== DEFAULTS.market || status !== DEFAULTS.status || time !== DEFAULTS.time;
  const set = (key: keyof typeof DEFAULTS, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === DEFAULTS[key]) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const all: Row[] = list.flatMap((m, i) => (queries[i]?.data ?? []).map((x) => ({ m, c: x })));
  all.sort((a, b) => b.c.proposedAt.localeCompare(a.c.proposedAt));
  const since = TIME[time].seconds === null ? null : now - TIME[time].seconds * 1000;
  const statuses: readonly ClaimStatus[] = STATUS[status].statuses;
  const rows = all.filter((r) => (market === "all" || r.m.slug === market) && statuses.includes(r.c.status) && (since === null || Date.parse(r.c.proposedAt) >= since));
  const loading = !markets.data || queries.some((q) => q.isPending);
  const failed = list.flatMap((m, i) => (queries[i]?.isError ? [{ m, error: queries[i].error }] : []));
  const capped = list.filter((m, i) => (queries[i]?.data?.length ?? 0) >= FIXINGS_LIMIT);

  return (
    <section className={o.proposals} aria-labelledby="proposals-title">
      <h2 id="proposals-title" className={o.heading}>
        Transfer proposals
      </h2>
      <div className={s.tablePanel}>
        <div className={o.filters}>
          <Dropdown<string>
            label="Market"
            prefix="Market:"
            align="start"
            value={market}
            onChange={(v) => set("market", v)}
            options={[{ value: "all", label: "All markets", text: "All markets" }, ...list.map((m) => ({ value: m.slug, label: <><Avatar marketId={m.slug} size="xs" />{m.player.name}</>, text: m.player.name }))]}
          />
          <Dropdown<StatusKey> label="Status" prefix="Status:" align="start" value={status} onChange={(v) => set("status", v)} options={(Object.keys(STATUS) as StatusKey[]).map((k) => ({ value: k, label: STATUS[k].label, text: STATUS[k].label }))} />
          <Dropdown<TimeKey> label="Proposed" prefix="Proposed:" align="start" value={time} onChange={(v) => set("time", v)} options={(Object.keys(TIME) as TimeKey[]).map((k) => ({ value: k, label: TIME[k].label, text: TIME[k].label }))} />
          <span className={o.count} aria-live="polite">
            {loading ? "" : `${rows.length} of ${all.length} ${all.length === 1 ? "proposal" : "proposals"}`}
          </span>
        </div>
        {markets.isError && !markets.data ? (
          <Failure title="Proposals unavailable" error={markets.error} compact />
        ) : loading ? (
          <Loading compact />
        ) : rows.length === 0 ? (
          all.length === 0 ? (
            <Empty title="No transfers proposed yet" compact>
              Proposals of every market appear here with their status.
            </Empty>
          ) : (
            <Empty title="No proposal matches these filters" compact action={filtered && <Button size="sm" onClick={() => setParams({}, { replace: true })}>Show active proposals</Button>}>
              {all.length} {all.length === 1 ? "proposal is" : "proposals are"} hidden by the filters.
            </Empty>
          )
        ) : (
          <div className={t.scroll}>
            <table role="table" className={`${t.table} ${t.stack} ${t.list}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Market</th>
                  <th role="columnheader" scope="col" className={t.num}>Fee</th>
                  <th role="columnheader" scope="col">Source</th>
                  <th role="columnheader" scope="col" className={s.colDate}>Proposed</th>
                  <th role="columnheader" scope="col" className={s.colStatus}>Status</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((r) => (
                  <ProposalRow key={`${r.m.slug}/${r.c.id}`} row={r} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {failed.map((f) => (
          <p key={f.m.slug} className={t.caption} role="alert">
            The proposals of {f.m.player.name} could not be read. {describeFailure(f.error)}
          </p>
        ))}
        {capped.map((m) => (
          <p key={m.slug} className={t.caption}>
            {m.player.name}: the latest {FIXINGS_LIMIT} proposals are included. Older ones are not listed here.
          </p>
        ))}
      </div>
    </section>
  );
}

function ProposalRow({ row: { m, c: x }, now }: { row: Row; now: number }) {
  const at = Date.parse(x.proposedAt);
  const fee = BigInt(x.feeUsd), mark = BigInt(m.markPrice);
  // the move still ahead: from the current mark to the fee, while the proposal can still move the mark
  const move = ACTIVE.includes(x.status) && mark > 0n ? changePercentE6(((fee - mark) * 1_000_000n) / mark) : null;
  return (
    <tr role="row" className={s.linkRow}>
      <td role="cell" data-label="Market" data-slot="title">
        <span className={o.market}>
          <Avatar marketId={m.slug} size="sm" />
          {/* The link covers the whole row. */}
          <Link to={`/admin/proposals/${encodeURIComponent(m.slug)}/${encodeURIComponent(x.id)}`} className={s.rowLink}>
            {x.player}
          </Link>
        </span>
      </td>
      <td role="cell" data-label="Fee" data-slot="value" className={t.num} title={usdFee(fee)}>
        <span className={c.stack}>
          <Num>{usdMillions(fee)}</Num>
          {move && <span className={c.sub} title="From the current mark to the proposed fee">{move} from the mark</span>}
        </span>
      </td>
      <td role="cell" data-label="Source" data-slot="detail" className={t.muted}>
        {x.source}
      </td>
      <td role="cell" data-label="Proposed" data-slot="meta">
        <time dateTime={x.proposedAt} title={fullTime(at)}>
          {absolute(at, now)}
        </time>
      </td>
      <td role="cell" data-label="Status" data-slot="end">
        <ClaimStatusText status={x.status} />
      </td>
    </tr>
  );
}
