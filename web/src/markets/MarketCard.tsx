// A market's card and the cells it shares with the markets table (DESIGN.md 10.4): the player's identity, the phase,
// the mark with its 24-hour change, and a grid of figures. The markets page and the operator page show the same card
// with their own figures and their own link target. A figure the index does not cover shows a dash and the reason.
import type { MarketSummary } from "@ballmark/sdk/api-types";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Avatar } from "../identity/Avatar";
import { changePercentE6, DASH, usdMillions } from "../lib/format";
import { marketStatus } from "../lib/market";
import { useNetwork } from "../network/NetworkProvider";
import { useLiveMarketState } from "../network/queries";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import { Num } from "../ui/Num";
import { Skeleton } from "../ui/states";
import { Tag, type TagTone } from "../ui/Tag";
import { InfoTip } from "../ui/Tip";
import { change24h, type Covered, PHASE_LABEL } from "./summary";
import s from "./MarketCard.module.css";

/** The phase label, refined with the oracle's age for the selected market (a stale oracle pauses it). */
export function usePhase(m: MarketSummary): { label: string; tone: TagTone } {
  const { config } = useNetwork();
  const live = useLiveMarketState().data;
  if (live && config.data && config.data.market.address === m.address) {
    const st = marketStatus(live, config.data.market.params);
    return { label: st.label, tone: st.tone === "caution" ? "warning" : st.tone === "negative" ? "negative" : "neutral" };
  }
  const tone: TagTone = m.phase === "DEFICIT" || m.phase === "WIND_DOWN" ? "negative" : m.phase.startsWith("FIXING") ? "warning" : "neutral";
  return { label: PHASE_LABEL[m.phase], tone };
}

/** The phase: "Open" in quiet text, any other phase as a tag. */
export function MarketState({ m }: { m: MarketSummary }) {
  const st = usePhase(m);
  return st.label === "Open" ? <span className={s.open}>Open</span> : <Tag tone={st.tone}>{st.label}</Tag>;
}

/** The player's icon, name and facts. The name is the one link of its row or card, and its target covers the whole. */
export function MarketIdentity({ m, size, to }: { m: MarketSummary; size: "md" | "lg"; to: string }) {
  const facts = [m.player.club, m.player.position].filter(Boolean).join(" · ");
  // the operator runs activity bots on its test markets (GET /config operatorAccounts)
  const { config } = useNetwork();
  const bots = (config.data?.operatorAccounts ?? []).some((a) => a.role === "activity-bot");
  return (
    <span className={s.identity}>
      <Avatar marketId={m.slug} size={size} />
      <span className={s.names}>
        <Link to={to} className={s.name}>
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

/** A derived figure, or a dash with the reason when the indexed history does not cover it. */
export function Derived({ v, render }: { v: Covered<bigint>; render: (x: bigint) => ReactNode }) {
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
export function ChangeCell({ v }: { v: Covered<bigint> }) {
  if (!v.ok || !v.note) return <Derived v={v} render={(x) => <Change value={x} />} />;
  return (
    <span className={s.stack} title={`${v.note} Derived from indexed history.`}>
      <Change value={v.value} />
      <span className={s.sub}>since opening</span>
    </span>
  );
}

export interface CardFigure { label: string; value: ReactNode }

/**
 * One market as a card: identity and tools, an optional part (the markets page's sparkline), the mark with its
 * 24-hour change and an optional note at the row's end (the operator's phase), and two columns of figures. The whole
 * card opens `to`.
 */
export function MarketCard(props: { m: MarketSummary; now: number; to: string; tools?: ReactNode; aside?: ReactNode; figures: CardFigure[]; children?: ReactNode }) {
  const { m, now, to, tools, aside, figures, children } = props;
  const pre = m.phase === "PRE_OPENING";
  return (
    <li className={s.card}>
      <div className={s.head}>
        <MarketIdentity m={m} size="lg" to={to} />
        {tools && <span className={s.tools}>{tools}</span>}
      </div>
      {children}
      <div className={s.price}>
        <span className={s.mark} title={pre ? "No traded price before the opening" : undefined}>
          {pre ? DASH : <Num>{usdMillions(BigInt(m.markPrice))}</Num>}
        </span>
        <ChangeCell v={change24h(m, now)} />
        {aside && <span className={s.aside}>{aside}</span>}
      </div>
      <dl className={s.figures}>
        {figures.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

/** A card while the market list loads, with the same parts and figure labels, so nothing moves when it arrives. */
export function MarketCardSkeleton({ labels, children }: { labels: string[]; children?: ReactNode }) {
  return (
    <li className={s.card} aria-hidden="true">
      <div className={s.head}>
        <span className={s.identity}>
          <span className={`${s.avatarSkeleton} ${s.avatarSkeletonLg}`} />
          <span className={s.names}>
            <Skeleton width="16ch" className={s.name} />
            <Skeleton width="22ch" className={s.facts} />
          </span>
        </span>
      </div>
      {children}
      <div className={s.price}>
        <Skeleton width="6ch" className={s.mark} />
      </div>
      <dl className={s.figures}>
        {labels.map((l) => (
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
