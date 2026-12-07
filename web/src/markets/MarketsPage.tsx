// The markets index (DESIGN.md 10.4): every market of this deployment, from GET /markets. A table on one column grid
// from 1024 px, cards below. Search, an All / Watchlist filter and sorting work on the loaded list. The 24-hour
// sparkline, change and volume come only from indexed history; without coverage they show a dash and the reason.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { useDeferredValue, useMemo, useState } from "react";
import { useNow } from "../hooks/useNow";
import { DASH, usdMillions, price, units, usdc } from "../lib/format";
import { Button } from "../ui/Button";
import { Dropdown } from "../ui/Dropdown";
import { SortIcon } from "../ui/icons";
import { Num } from "../ui/Num";
import { SearchField } from "../ui/SearchField";
import { Segmented } from "../ui/Segmented";
import { Empty, Failure, Skeleton } from "../ui/states";
import { type SparkSeries, sparkSeries } from "./spark";
import { Sparkline } from "./Sparkline";
import { ChangeCell, Derived, MarketCard, MarketCardSkeleton, MarketIdentity, MarketState, usePhase } from "./MarketCard";
import { change24h, matches, oiValue, type SortDir, type SortKey, sortMarkets, volume24h } from "./summary";
import { useMarkets } from "./useMarkets";
import { useWatchlist } from "./watchlist";
import { WatchStar } from "./WatchStar";
import c from "./MarketCard.module.css";
import s from "./MarketsPage.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

type Filter = "all" | "watchlist";

const SORTS: { key: SortKey; label: string; dir: SortDir }[] = [
  { key: "oi", label: "Open interest", dir: "desc" },
  { key: "volume", label: "24h volume", dir: "desc" },
  { key: "change", label: "24h change", dir: "desc" },
  { key: "mark", label: "Mark", dir: "desc" },
  { key: "name", label: "Name", dir: "asc" },
];

export function MarketsPage() {
  const markets = useMarkets();
  const watch = useWatchlist();
  const now = Math.floor(useNow(30_000) / 1000);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "oi", dir: "desc" });
  const q = useDeferredValue(query);
  const spark = useSparks(markets.data, now);
  const all = markets.data ?? null;
  const watched = useMemo(() => (all ? all.filter((m) => watch.list.includes(m.address)) : null), [all, watch.list]);
  const rows = useMemo(() => {
    const base = filter === "watchlist" ? watched : all;
    return base ? sortMarkets(base.filter((m) => matches(m, q)), sort.key, sort.dir, now) : null;
  }, [all, watched, filter, q, sort, now]);
  const toggleSort = (key: SortKey) => setSort((cur) => (cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));

  const empty =
    rows && rows.length === 0 ? (
      q.trim() ? (
        <Empty title={`No market matches "${q.trim()}"`} action={<Button size="sm" onClick={() => setQuery("")}>Clear search</Button>}>
          Search looks at the player, the club and the position.
        </Empty>
      ) : filter === "watchlist" ? (
        <Empty title="No markets in your watchlist" action={<Button size="sm" onClick={() => setFilter("all")}>Show all markets</Button>}>
          Select the star on a market to follow it here. The watchlist is kept in this browser.
        </Empty>
      ) : (
        <Empty title="No markets yet">This deployment has no market.</Empty>
      )
    ) : null;

  return (
    <div className={s.page}>
      <header className={s.toolbar}>
        <div className={s.titleRow}>
          <div className={s.titles}>
            <h1 className={s.title}>Markets</h1>
            <p className={s.meta}>{all ? `${all.length} ${all.length === 1 ? "market" : "markets"} on players' transfer values` : <Skeleton width="24ch" />}</p>
          </div>
          <SearchField className={s.search} value={query} onChange={setQuery} label="Search markets" placeholder="Search players" />
        </div>
        <div className={s.filterRow}>
          <Segmented<Filter>
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: <>All <span className={s.count}>{all ? all.length : " "}</span></> },
              { value: "watchlist", label: <>Watchlist <span className={s.count}>{watched ? watched.length : " "}</span></> },
            ]}
          />
          <SortMenu sort={sort} onChange={setSort} />
        </div>
      </header>

      {markets.isError && !markets.data ? (
        <div className={s.tablePanel}>
          <Failure title="Markets unavailable" error={markets.error} compact />
        </div>
      ) : (
        <>
          <div className={s.tablePanel}>
          <table className={s.table} aria-busy={!rows || undefined}>
            <caption className="visually-hidden">
              Markets, sorted by {SORTS.find((x) => x.key === sort.key)?.label.toLowerCase()}, {sort.dir === "asc" ? "ascending" : "descending"}
            </caption>
            <colgroup>
              <col />
              <col className={s.colSpark} />
              <col className={s.colMark} />
              <col className={s.colChange} />
              <col className={s.colOi} />
              <col className={s.colVolume} />
              <col className={s.colState} />
              <col className={s.colStar} />
            </colgroup>
            <thead>
              <tr>
                <SortHeader label="Market" k="name" sort={sort} onSort={toggleSort} />
                <th scope="col">24h</th>
                <SortHeader label="Mark" k="mark" sort={sort} onSort={toggleSort} numeric />
                <SortHeader label="24h change" k="change" sort={sort} onSort={toggleSort} numeric />
                <SortHeader label="Open interest" k="oi" sort={sort} onSort={toggleSort} numeric />
                <SortHeader label="24h volume" k="volume" sort={sort} onSort={toggleSort} numeric />
                <th scope="col">State</th>
                <th scope="col">
                  <span className="visually-hidden">Watchlist</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows ? rows.map((m) => <Row key={m.slug} m={m} now={now} spark={spark(m)} watched={watch.list.includes(m.address)} onWatch={() => watch.toggle(m.address)} />) : <SkeletonRow />}
            </tbody>
          </table>
          </div>
          <ul className={s.cards} aria-busy={!rows || undefined} aria-label="Markets">
            {rows ? rows.map((m) => <Card key={m.slug} m={m} now={now} spark={spark(m)} watched={watch.list.includes(m.address)} onWatch={() => watch.toggle(m.address)} />) : <SkeletonCard />}
          </ul>
          {empty && <div className={s.empty}>{empty}</div>}
        </>
      )}
    </div>
  );
}

/** Sparkline series per market, from each summary's own `mark24h`: no request per row. */
function useSparks(markets: MarketSummary[] | undefined, now: number): (m: MarketSummary) => SparkSeries | null {
  const series = useMemo(() => new Map((markets ?? []).map((m) => [m.address, sparkSeries(m, now)])), [markets, now]);
  return (m) => series.get(m.address) ?? null;
}

function SortHeader({ label, k, sort, onSort, numeric = false }: { label: string; k: SortKey; sort: { key: SortKey; dir: SortDir }; onSort: (k: SortKey) => void; numeric?: boolean }) {
  const active = sort.key === k;
  return (
    <th scope="col" className={numeric ? s.numeric : undefined} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" className={s.sort} data-active={active} onClick={() => onSort(k)}>
        {numeric && <SortIcon sorted={active ? sort.dir : null} className={s.sortIcon} />}
        {label}
        {!numeric && <SortIcon sorted={active ? sort.dir : null} className={s.sortIcon} />}
      </button>
    </th>
  );
}

/** Below 1024 px the cards have no column headers; this dropdown sorts them. */
function SortMenu({ sort, onChange }: { sort: { key: SortKey; dir: SortDir }; onChange: (s: { key: SortKey; dir: SortDir }) => void }) {
  return (
    <div className={s.sortMenu}>
      <Dropdown<SortKey>
        label="Sort by"
        prefix="Sort:"
        variant="ghost"
        value={sort.key}
        onChange={(k) => onChange({ key: k, dir: SORTS.find((x) => x.key === k)!.dir })}
        options={SORTS.map((x) => ({ value: x.key, label: x.label, text: x.label }))}
      />
    </div>
  );
}

interface ItemProps { m: MarketSummary; now: number; spark: SparkSeries | null; watched: boolean; onWatch: () => void }

const NOT_OPEN: SparkSeries = { ok: false, reason: "The market is waiting for its opening auction." };

function Row({ m, now, spark, watched, onWatch }: ItemProps) {
  const mark = BigInt(m.markPrice), pre = m.phase === "PRE_OPENING";
  return (
    <tr className={s.row}>
      <td>
        <MarketIdentity m={m} size="md" to={`/markets/${m.slug}`} />
      </td>
      <td className={s.sparkCell}>
        <Sparkline series={pre ? NOT_OPEN : spark} />
      </td>
      <td className={s.numeric} title={pre ? "No traded price before the opening" : `${price(mark)} ($m)`}>
        {pre ? DASH : <AnimatedNumber className={s.strong} text={usdMillions(mark)} value={mark} />}
      </td>
      <td className={s.numeric}>
        <ChangeCell v={change24h(m, now)} />
      </td>
      <td className={s.numeric}>
        <span className={c.stack}>
          <Num>{`${usdc(oiValue(m))} USDC`}</Num>
          <span className={c.sub}>
            <Num>{units(BigInt(m.oiLong), "floor")}</Num> units
          </span>
        </span>
      </td>
      <td className={s.numeric}>
        <Derived v={volume24h(m, now)} render={(x) => <Num>{`${usdc(x)} USDC`}</Num>} />
      </td>
      <td>
        <MarketState m={m} />
      </td>
      <td className={s.starCell}>
        <WatchStar on={watched} name={m.player.name} onToggle={onWatch} />
      </td>
    </tr>
  );
}

/** In a card the normal state goes unsaid; any other state is a tag beside the star. */
function CardState({ m }: { m: MarketSummary }) {
  const st = usePhase(m);
  return st.label === "Open" ? null : <MarketState m={m} />;
}

function Card({ m, now, spark, watched, onWatch }: ItemProps) {
  const pre = m.phase === "PRE_OPENING";
  return (
    <MarketCard
      m={m}
      now={now}
      to={`/markets/${m.slug}`}
      tools={
        <>
          <CardState m={m} />
          <WatchStar on={watched} name={m.player.name} onToggle={onWatch} />
        </>
      }
      figures={[
        { label: "Open interest", value: <><Num>{usdc(oiValue(m))}</Num> USDC</> },
        { label: "24h volume", value: <Derived v={volume24h(m, now)} render={(x) => <><Num>{usdc(x)}</Num> USDC</>} /> },
      ]}
    >
      <div className={s.cardSpark}>
        <Sparkline size="lg" series={pre ? NOT_OPEN : spark} />
      </div>
    </MarketCard>
  );
}

function SkeletonRow() {
  return (
    <tr className={s.row} aria-hidden="true">
      <td>
        <span className={c.identity}>
          <span className={c.avatarSkeleton} />
          <span className={c.names}>
            <Skeleton width="16ch" className={c.name} />
            <Skeleton width="22ch" className={c.facts} />
          </span>
        </span>
      </td>
      <td className={s.sparkCell}>
        <Sparkline series={null} />
      </td>
      <td className={s.numeric}><Skeleton width="6ch" /></td>
      <td className={s.numeric}><Skeleton width="6ch" /></td>
      <td className={s.numeric}><Skeleton width="12ch" lines={2} /></td>
      <td className={s.numeric}><Skeleton width="10ch" /></td>
      <td><Skeleton width="5ch" /></td>
      <td />
    </tr>
  );
}

function SkeletonCard() {
  return (
    <MarketCardSkeleton labels={["Open interest", "24h volume"]}>
      <div className={s.cardSpark}>
        <Sparkline size="lg" series={null} />
      </div>
    </MarketCardSkeleton>
  );
}
