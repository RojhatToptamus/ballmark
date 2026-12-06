// The markets index (DESIGN.md 10.4): every market of this deployment, from GET /markets. A table on one column grid
// from 1024 px, cards below. Search, an All / Watchlist filter and sorting work on the loaded list. The 24-hour
// sparkline, change and volume come only from indexed history; without coverage they show a dash and the reason.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { Link } from "react-router";
import { useNow } from "../hooks/useNow";
import { Avatar } from "../identity/Avatar";
import { changePercentE6, DASH, usdMillions, price, units, usdc } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useLiveMarketState } from "../network/queries";
import { Button } from "../ui/Button";
import { Dropdown } from "../ui/Dropdown";
import { SortIcon } from "../ui/icons";
import { Num } from "../ui/Num";
import { SearchField } from "../ui/SearchField";
import { Segmented } from "../ui/Segmented";
import { Empty, Failure, Skeleton } from "../ui/states";
import { Tag, type TagTone } from "../ui/Tag";
import { InfoTip } from "../ui/Tip";
import { type SparkSeries, sparkSeries } from "./spark";
import { Sparkline } from "./Sparkline";
import { change24h, type Covered, matches, oiValue, PHASE_LABEL, type SortDir, type SortKey, sortMarkets, volume24h } from "./summary";
import { useMarkets } from "./useMarkets";
import { useWatchlist } from "./watchlist";
import { WatchStar } from "./WatchStar";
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
  // a retired market leaves the list; its page stays reachable by its own address for the holders
  const all = useMemo(() => markets.data?.filter((m) => m.phase !== "RETIRED") ?? null, [markets.data]);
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

/** The phase label, refined with the oracle's age for the selected market (a stale oracle pauses it). */
function usePhase(m: MarketSummary): { label: string; tone: TagTone } {
  const { config } = useNetwork();
  const live = useLiveMarketState().data;
  if (live && config.data && config.data.market.address === m.address) {
    const st = marketStatus(live, config.data.market.params);
    return { label: st.label, tone: st.tone === "caution" ? "warning" : st.tone === "negative" ? "negative" : "neutral" };
  }
  const tone: TagTone = m.phase === "DEFICIT" || m.phase === "WIND_DOWN" ? "negative" : m.phase.startsWith("FIXING") ? "warning" : "neutral";
  return { label: PHASE_LABEL[m.phase], tone };
}

function State({ m }: { m: MarketSummary }) {
  const st = usePhase(m);
  return st.label === "Open" ? <span className={s.open}>Open</span> : <Tag tone={st.tone}>{st.label}</Tag>;
}

/** In a card the normal state goes unsaid; any other state is a tag beside the star. */
function CardState({ m }: { m: MarketSummary }) {
  const st = usePhase(m);
  return st.label === "Open" ? null : <Tag tone={st.tone}>{st.label}</Tag>;
}

function Identity({ m, size }: { m: MarketSummary; size: "md" | "lg" }) {
  const facts = [m.player.club, m.player.position].filter(Boolean).join(" · ");
  // the operator runs activity bots on its test markets (GET /config operatorAccounts)
  const { config } = useNetwork();
  const bots = (config.data?.operatorAccounts ?? []).some((a) => a.role === "activity-bot");
  return (
    <span className={s.identity}>
      <Avatar club={m.player.club} player={m.player.name} marketId={m.slug} size={size} />
      <span className={s.names}>
        <Link to={`/markets/${m.slug}`} className={s.name}>
          {m.player.name}
        </Link>
        <span className={s.facts}>
          {facts}
          {m.player.fictional && <>{facts ? " · " : ""}Fictional</>}
          {bots && <>{facts || m.player.fictional ? " · " : ""}Simulated activity</>}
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
  return <span title={v.note ? `${v.note} Derived from indexed history.` : "Derived from indexed history."}>{render(v.value)}</span>;
}

const Change = ({ value }: { value: bigint }) => <AnimatedNumber className={value > 0n ? s.up : value < 0n ? s.down : undefined} text={changePercentE6(value)} value={value} />;

/** The 24h change; when its reference is the opening (a market younger than 24 hours), it says so under the value. */
function ChangeCell({ v }: { v: Covered<bigint> }) {
  if (!v.ok || !v.note) return <Derived v={v} render={(x) => <Change value={x} />} />;
  return (
    <span className={s.stack} title={`${v.note} Derived from indexed history.`}>
      <Change value={v.value} />
      <span className={s.sub}>since opening</span>
    </span>
  );
}

interface ItemProps { m: MarketSummary; now: number; spark: SparkSeries | null; watched: boolean; onWatch: () => void }

const NOT_OPEN: SparkSeries = { ok: false, reason: "The market is waiting for its opening auction." };

function Row({ m, now, spark, watched, onWatch }: ItemProps) {
  const mark = BigInt(m.markPrice), pre = m.phase === "PRE_OPENING";
  return (
    <tr className={s.row}>
      <td>
        <Identity m={m} size="md" />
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
        <State m={m} />
      </td>
      <td className={s.starCell}>
        <WatchStar on={watched} name={m.player.name} onToggle={onWatch} />
      </td>
    </tr>
  );
}

function Card({ m, now, spark, watched, onWatch }: ItemProps) {
  const mark = BigInt(m.markPrice), pre = m.phase === "PRE_OPENING";
  return (
    <li className={s.card}>
      <div className={s.cardHead}>
        <Identity m={m} size="lg" />
        <span className={s.cardTools}>
          <CardState m={m} />
          <WatchStar on={watched} name={m.player.name} onToggle={onWatch} />
        </span>
      </div>
      <div className={s.cardSpark}>
        <Sparkline size="lg" series={pre ? NOT_OPEN : spark} />
      </div>
      <div className={s.cardPrice}>
        <span className={s.cardMark}>{pre ? DASH : <Num>{usdMillions(mark)}</Num>}</span>
        <ChangeCell v={change24h(m, now)} />
      </div>
      <dl className={s.cardStats}>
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
            <Skeleton width="16ch" className={s.name} />
            <Skeleton width="22ch" className={s.facts} />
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
    <li className={s.card} aria-hidden="true">
      <div className={s.cardHead}>
        <span className={s.identity}>
          <span className={`${s.avatarSkeleton} ${s.avatarSkeletonLg}`} />
          <span className={s.names}>
            <Skeleton width="16ch" className={s.name} />
            <Skeleton width="22ch" className={s.facts} />
          </span>
        </span>
      </div>
      <div className={s.cardSpark}>
        <Sparkline size="lg" series={null} />
      </div>
      <div className={s.cardPrice}>
        <Skeleton width="6ch" className={s.cardMark} />
      </div>
      <dl className={s.cardStats}>
        {["Open interest", "24h volume"].map((l) => (
          <div key={l}>
            <dt>{l}</dt>
            <dd>
              <Skeleton width="8ch" />
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
