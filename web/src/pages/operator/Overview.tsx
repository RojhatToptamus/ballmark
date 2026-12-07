// The operator's overview (/admin): every market as a card that opens its page, and every transfer proposal of every
// market in one table. Each figure comes from the API as it is: the market list (GET /markets), each market's claims
// and self-service switch, and the agents' own reports (GET /api/agents/).
import type { AgentView } from "@ballmark/sdk/agents-api";
import type { AuthSession, MarketSummary } from "@ballmark/sdk/api-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNow } from "../../hooks/useNow";
import { api } from "../../lib/api";
import { absolute, DASH, usdMillions } from "../../lib/format";
import { MarketCard, MarketCardSkeleton, MarketState } from "../../markets/MarketCard";
import c from "../../markets/MarketCard.module.css";
import { useMarkets } from "../../markets/useMarkets";
import { useMarketsFixings } from "../../network/queries";
import { Button } from "../../ui/Button";
import { PageHeader } from "../../ui/PageHeader";
import { Failure, Skeleton } from "../../ui/states";
import { Tag } from "../../ui/Tag";
import { PauseAllAgents, useAgents } from "../agents/AgentsSection";
import { useDemoTransfers } from "../DemoTransfersSection";
import s from "../pages.module.css";
import o from "./Operator.module.css";
import { ProposalsTable } from "./ProposalsTable";
import { SESSION_KEY } from "./session";

const FIGURES = ["Opening", "Self-service fees", "Agents", "Proposals"];

export function Overview() {
  const markets = useMarkets();
  const now = Math.floor(useNow(30_000) / 1000);
  return (
    <div className={s.page}>
      <PageHeader
        title="Operator"
        meta="Every market at a glance and every transfer proposal in one list. Open a market for its opening, its self-service fees and its agents."
        actions={
          <>
            <PauseAllAgents />
            <SignOut />
          </>
        }
      />
      <section aria-labelledby="markets-title">
        <h2 id="markets-title" className={o.heading}>
          Markets
        </h2>
        {markets.isError && !markets.data ? (
          <div className={s.panel}>
            <Failure title="Markets unavailable" error={markets.error} compact />
          </div>
        ) : (
          <ul className={o.cards} aria-label="Markets" aria-busy={!markets.data || undefined}>
            {markets.data ? markets.data.map((m) => <OperatorCard key={m.slug} m={m} now={now} />) : <MarketCardSkeleton labels={FIGURES} />}
          </ul>
        )}
      </section>
      <ProposalsTable />
    </div>
  );
}

function SignOut() {
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api.logout(),
    onSettled: () => queryClient.setQueryData<AuthSession>(SESSION_KEY, { signedIn: false }),
  });
  return (
    <Button size="sm" loading={logout.isPending} onClick={() => logout.mutate()}>
      Sign out as operator
    </Button>
  );
}

/** A figure with a quiet second line under it. */
const Stack = ({ main, sub }: { main: string; sub: string | null }) => (
  <span className={c.stackStart}>
    <span>{main}</span>
    {sub && <span className={c.sub}>{sub}</span>}
  </span>
);

const STATE_WORD: Record<AgentView["state"], string> = { running: "running", blocked: "blocked", paused: "paused", stopped: "stopped" };

/** The market's agents by the state each reports: the first state on the first line, the others under it. */
function agentsText(agents: AgentView[]): { main: string; sub: string | null } {
  if (agents.length === 0) return { main: "None", sub: null };
  const parts = (Object.keys(STATE_WORD) as AgentView["state"][]).map((st) => [st, agents.filter((x) => x.state === st).length] as const).filter(([, n]) => n > 0).map(([st, n]) => `${n} ${STATE_WORD[st]}`);
  return { main: parts[0], sub: parts.slice(1).join(" · ") || null };
}

function OperatorCard({ m, now }: { m: MarketSummary; now: number }) {
  const demo = useDemoTransfers(m.slug);
  const agents = useAgents();
  const [fixings] = useMarketsFixings([m.slug]);
  const claims = fixings.data;
  const waiting = claims?.filter((x) => x.status === "PROPOSED").length ?? 0;
  const onUma = claims?.filter((x) => x.status === "UNDER_REVIEW" || x.status === "APPROVED" || x.status === "CARRYING").length ?? 0;
  const mine = agents.data?.agents.filter((x) => x.market === m.slug);
  return (
    <MarketCard
      m={m}
      now={now}
      to={`/admin/markets/${encodeURIComponent(m.slug)}`}
      aside={<MarketState m={m} />}
      figures={[
        {
          label: "Opening",
          value: m.opening ? <Stack main={usdMillions(BigInt(m.opening.price))} sub={absolute(m.opening.blockTime * 1000, now * 1000)} /> : "Not yet",
        },
        {
          label: "Self-service fees",
          value: demo.data ? demo.data.active ? <Tag tone="warning">On</Tag> : <Tag>Off</Tag> : demo.isError ? DASH : <Skeleton width="4ch" />,
        },
        { label: "Agents", value: mine ? <Stack {...agentsText(mine)} /> : agents.isError ? DASH : <Skeleton width="8ch" /> },
        {
          label: "Proposals",
          value: claims ? (
            waiting + onUma === 0 ? (
              "None pending"
            ) : (
              <Stack main={waiting > 0 ? `${waiting} to decide` : `${onUma} on UMA`} sub={waiting > 0 && onUma > 0 ? `${onUma} on UMA` : null} />
            )
          ) : fixings.isError ? (
            DASH
          ) : (
            <Skeleton width="8ch" />
          ),
        },
      ]}
    />
  );
}
