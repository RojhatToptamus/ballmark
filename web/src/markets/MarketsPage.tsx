// The markets index (DESIGN.md 10.4): every market of this deployment, from GET /markets. A table from 768 px, cards
// below. Sort and search work on the loaded list. 24 h change and volume come only from indexed history and show "—"
// with the reason when the history does not cover the period.
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { Link } from "react-router";
import { useNow } from "../hooks/useNow";
import { Avatar } from "../identity/Avatar";
import { describeFailure } from "../lib/failure";
import { changePercentE6, DASH, eurMillions, price, units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useLiveMarketState } from "../network/queries";
import { SortIcon, Search } from "../ui/icons";
import { Num } from "../ui/Num";
import { PageHeader } from "../ui/PageHeader";
import { Failure, Skeleton } from "../ui/states";
import { Tag, type TagTone } from "../ui/Tag";
import { InfoTip } from "../ui/Tip";
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { change24h, type Covered, matches, oiValue, PHASE_LABEL, type SortDir, type SortKey, sortMarkets, volume24h } from "./summary";
import { useMarkets } from "./useMarkets";
import s from "./MarketsPage.module.css";

const COLUMNS: { key: SortKey | "state"; label: string; numeric?: boolean }[] = [
  { key: "name", label: "Market" },
  { key: "mark", label: "Mark", numeric: true },
  { key: "change", label: "24h change", numeric: true },
  { key: "oi", label: "Open interest", numeric: true },
  { key: "volume", label: "24h volume", numeric: true },
  { key: "state", label: "State" },
];

export function MarketsPage() {
  const markets = useMarkets();
  const now = Math.floor(useNow(30_000) / 1000);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "oi", dir: "desc" });
  const q = useDeferredValue(query);
  const rows = useMemo(() => (markets.data ? sortMarkets(markets.data.filter((m) => matches(m, q)), sort.key, sort.dir, now) : null), [markets.data, q, sort, now]);
  const count = markets.data?.length;
  const toggle = (key: SortKey) => setSort((cur) => (cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  return (
    <div className={s.page}>
      <PageHeader
        title="Markets"
        meta={count === undefined ? <Skeleton width="8ch" /> : `${count} ${count === 1 ? "market" : "markets"}`}
        actions={
          <label className={s.search}>
            <Search className={s.searchIcon} />
            <span className="visually-hidden">Search markets</span>
            <input type="search" placeholder="Search player or club" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
        }
      />
      {markets.isError && !markets.data ? (
        <Failure title="Markets unavailable">{describeFailure(markets.error)}</Failure>
      ) : (
        <>
          <table className={s.table} aria-busy={!rows || undefined}>
            <caption className="visually-hidden">Markets, sorted by {COLUMNS.find((c) => c.key === sort.key)?.label.toLowerCase()}, {sort.dir === "asc" ? "ascending" : "descending"}</caption>
            <colgroup>
              <col />
              <col className={s.colMark} />
              <col className={s.colChange} />
              <col className={s.colOi} />
              <col className={s.colVolume} />
              <col className={s.colState} />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.key} scope="col" className={c.numeric ? s.numeric : undefined} aria-sort={c.key === sort.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                    {c.key === "state" ? (
                      c.label
                    ) : (
                      <button type="button" className={s.sort} onClick={() => toggle(c.key as SortKey)}>
                        {c.label}
                        <SortIcon sorted={c.key === sort.key ? sort.dir : null} className={s.sortIcon} data-active={c.key === sort.key} />
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows ? rows.map((m) => <Row key={m.id} m={m} now={now} />) : <SkeletonRow />}
            </tbody>
          </table>
          <ul className={s.cards} aria-busy={!rows || undefined} aria-label="Markets">
            {rows ? rows.map((m) => <Card key={m.id} m={m} now={now} />) : <SkeletonCard />}
          </ul>
          {rows && rows.length === 0 && <p className={s.none}>{markets.data?.length ? `No market matches "${query.trim()}".` : "This deployment has no market yet."}</p>}
        </>
      )}
    </div>
  );
}

/** The phase label, refined with the oracle's age for this deployment's market (a stale oracle pauses it). */
function usePhase(m: MarketSummary): { label: string; tone: TagTone } {
  const { config } = useNetwork();
  const live = useLiveMarketState().data;
  if (live && config.data && config.data.market.address === m.address) {
    const st = marketStatus(live, config.data.market.params);
    return { label: st.label, tone: st.tone === "positive" ? "neutral" : st.tone === "caution" ? "warning" : st.tone === "negative" ? "negative" : "neutral" };
  }
  const tone: TagTone = m.phase === "DEFICIT" || m.phase === "WIND_DOWN" ? "negative" : m.phase.startsWith("FIXING") ? "warning" : "neutral";
  return { label: PHASE_LABEL[m.phase], tone };
}

function StateCell({ m }: { m: MarketSummary }) {
  const st = usePhase(m);
  return st.label === "Open" ? <span className={s.open}>Open</span> : <Tag tone={st.tone}>{st.label}</Tag>;
}

function Identity({ m, size }: { m: MarketSummary; size: "md" | "lg" }) {
  const facts = [m.player.club, m.player.position].filter(Boolean).join(" · ");
  return (
    <span className={s.identity}>
      <Avatar club={m.player.club} player={m.player.name} marketId={m.id} size={size} />
      <span className={s.names}>
        <Link to={`/markets/${m.id}`} className={s.name}>
          {m.player.name}
        </Link>
        <span className={s.facts}>
          {facts}
          {m.player.fictional && <>{facts ? " · " : ""}Fictional</>}
        </span>
      </span>
    </span>
  );
}

function Derived({ v, render }: { v: Covered<bigint>; render: (x: bigint) => ReactNode }) {
  if (!v.ok)
    return (
      <span className={s.unknown}>
        {DASH} <InfoTip label="Why this value is not shown">{v.reason}</InfoTip>
      </span>
    );
  return (
    <span title={v.note ? `${v.note} Derived from indexed history.` : "Derived from indexed history."}>
      {render(v.value)}
    </span>
  );
}

const Change = ({ value }: { value: bigint }) => <Num className={value > 0n ? s.up : value < 0n ? s.down : undefined}>{changePercentE6(value)}</Num>;

function Row({ m, now }: { m: MarketSummary; now: number }) {
  const mark = BigInt(m.markPrice), pre = m.phase === "PRE_OPENING";
  return (
    <tr className={s.row}>
      <td>
        <Identity m={m} size="md" />
      </td>
      <td className={s.numeric} title={pre ? "No traded price before the opening" : `${price(mark)} (€m)`}>
        {pre ? DASH : <Num>{eurMillions(mark)}</Num>}
      </td>
      <td className={s.numeric}>
        <Derived v={change24h(m, now)} render={(x) => <Change value={x} />} />
      </td>
      <td className={s.numeric}>
        <span className={s.stack}>
          <Num>{`${usdc(oiValue(m))} USDC`}</Num>
          <span className={s.sub}>
            <Num>{units(BigInt(m.oiLong), "floor")}</Num> units
          </span>
        </span>
      </td>
      <td className={s.numeric}>
        <Derived v={volume24h(m, now)} render={(x) => <Num>{`${usdc(x)} USDC`}</Num>} />
      </td>
      <td>
        <StateCell m={m} />
      </td>
    </tr>
  );
}

function Card({ m, now }: { m: MarketSummary; now: number }) {
  const mark = BigInt(m.markPrice), pre = m.phase === "PRE_OPENING";
  return (
    <li className={s.card}>
      <div className={s.cardHead}>
        <Identity m={m} size="lg" />
        <StateCell m={m} />
      </div>
      <dl className={s.cardStats}>
        <div>
          <dt>Mark</dt>
          <dd>{pre ? DASH : <Num>{eurMillions(mark)}</Num>}</dd>
        </div>
        <div>
          <dt>24h change</dt>
          <dd>
            <Derived v={change24h(m, now)} render={(x) => <Change value={x} />} />
          </dd>
        </div>
        <div>
          <dt>Open interest</dt>
          <dd>
            <Num>{usdc(oiValue(m))}</Num> USDC
          </dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>
            <Derived v={volume24h(m, now)} render={(x) => <><Num>{usdc(x)}</Num> USDC</>} />
          </dd>
        </div>
      </dl>
    </li>
  );
}

function SkeletonRow() {
  return (
    <tr className={s.row} aria-hidden="true">
      <td>
        <span className={s.identity}>
          <span className={s.avatarSkeleton} />
          <span className={s.names}>
            <Skeleton width="18ch" className={s.name} />
            <Skeleton width="24ch" className={s.facts} />
          </span>
        </span>
      </td>
      <td className={s.numeric}><Skeleton width="7ch" /></td>
      <td className={s.numeric}><Skeleton width="6ch" /></td>
      <td className={s.numeric}><Skeleton width="12ch" lines={2} /></td>
      <td className={s.numeric}><Skeleton width="11ch" /></td>
      <td><Skeleton width="6ch" /></td>
    </tr>
  );
}

function SkeletonCard() {
  return (
    <li className={s.card} aria-hidden="true">
      <div className={s.cardHead}>
        <span className={s.identity}>
          <span className={s.avatarSkeletonLg} />
          <span className={s.names}>
            <Skeleton width="18ch" className={s.name} />
            <Skeleton width="24ch" className={s.facts} />
          </span>
        </span>
        <Skeleton width="5ch" />
      </div>
      <dl className={s.cardStats}>
        {["Mark", "24h change", "Open interest", "24h volume"].map((l) => (
          <div key={l}>
            <dt>{l}</dt>
            <dd><Skeleton width="9ch" /></dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
