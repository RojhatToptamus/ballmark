// The operator's agents of the selected market (agents/, GET /api/agents/): what each one is for, its state and why, its
// wallet, balances, position, P&L, resting orders, last action and last error, all read by the agents from the chain.
// The operator can pause, resume or stop an agent and change its configuration within fixed bounds. Pausing every
// agent at once is on the operator's overview (PauseAllAgents). The proxy lets a command through only with the
// operator's session.
import type { AgentView } from "@ballmark/sdk/agents-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { type AgentCommand, agentsApi } from "../../lib/agents";
import { describeFailure, describeRefusal } from "../../lib/failure";
import { fullTime, price, shortAddress, sol, units, usdc, withSign } from "../../lib/format";
import { explorerUrl } from "../../lib/network";
import { useNetwork } from "../../network/NetworkProvider";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Num } from "../../ui/Num";
import { Empty, Failure, Loading } from "../../ui/states";
import { Tag, type TagTone } from "../../ui/Tag";
import { Term } from "../../ui/Tip";
import a from "../AdminPage.module.css";
import s from "../pages.module.css";
import c from "./AgentsSection.module.css";

const AGENTS_KEY = ["agents"] as const;
const TONE: Record<AgentView["state"], TagTone> = { running: "positive", blocked: "warning", paused: "neutral", stopped: "negative" };
const STATE: Record<AgentView["state"], string> = { running: "Running", blocked: "Blocked", paused: "Paused", stopped: "Stopped" };
const COMMAND_TEXT: Record<AgentCommand, { title: string; text: string; label: string }> = {
  pause: { title: "Pause this agent?", text: "Its resting orders are cancelled and it acts no more. Its position stays open.", label: "Pause" },
  resume: { title: "Resume this agent?", text: "It acts again from its next round, with its current configuration.", label: "Resume" },
  stop: { title: "Stop this agent?", text: "Its resting orders are cancelled and its position is closed with reduce trades until it is flat.", label: "Stop" },
};

const amount = (v: string | null, f: (x: bigint) => string) => (v === null ? "–" : f(BigInt(v)));
const signedUsdc = (v: string | null) => (v === null ? "–" : withSign(BigInt(v), usdc(BigInt(v))));

/** Every agent of every market, as the agents report them. */
export function useAgents() {
  return useQuery({ queryKey: AGENTS_KEY, queryFn: ({ signal }) => agentsApi.list(signal), refetchInterval: 5_000 });
}

export function AgentsSection() {
  const id = useId();
  const { market, config } = useNetwork();
  const agents = useAgents();
  const slug = market ?? config.data?.market.slug;
  const mine = agents.data?.agents.filter((x) => x.market === slug) ?? [];
  return (
    <section className={s.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>Agents</h2>
      {agents.data ? (
        mine.length === 0 ? (
          <Empty title="No agents for this market yet">Agents of an open market appear here after their first round.</Empty>
        ) : (
          mine.map((x) => <AgentCard key={x.id} agent={x} />)
        )
      ) : agents.isError ? (
        <Failure title="Agents unavailable">{describeFailure(agents.error)}</Failure>
      ) : (
        <Loading />
      )}
    </section>
  );
}

/** Pauses every agent of every market after a confirmation that says how many agents and markets it stops. */
export function PauseAllAgents() {
  const queryClient = useQueryClient();
  const agents = useAgents().data?.agents ?? [];
  const active = agents.filter((x) => x.operator === "active");
  const markets = new Set(active.map((x) => x.market)).size;
  const [confirm, setConfirm] = useState(false);
  const pauseAll = useMutation({
    mutationFn: () => agentsApi.pauseAll(),
    onSuccess: () => { setConfirm(false); void queryClient.invalidateQueries({ queryKey: AGENTS_KEY }); },
  });
  if (active.length === 0 && !confirm) return null;
  const count = `${active.length} ${active.length === 1 ? "agent" : "agents"}`;
  return (
    <>
      <Button size="sm" variant="danger" onClick={() => { pauseAll.reset(); setConfirm(true); }}>Pause all agents</Button>
      <Dialog open={confirm} onOpenChange={(o) => !pauseAll.isPending && setConfirm(o)} title={`Pause ${count}?`}
        description={`${active.length === 1 ? "One agent" : `${active.length} agents`} in ${markets} ${markets === 1 ? "market" : "markets"} cancel their resting orders and stop acting. Agents already paused or stopped stay as they are. Positions stay open. Resume each agent on its market's page.`}>
        {pauseAll.isError && <p className={a.problem} role="alert">{describeRefusal(pauseAll.error)}</p>}
        <div className={a.actions}>
          <Button onClick={() => setConfirm(false)} disabled={pauseAll.isPending}>Cancel</Button>
          <Button variant="danger" loading={pauseAll.isPending} onClick={() => pauseAll.mutate()}>Pause {count}</Button>
        </div>
      </Dialog>
    </>
  );
}

function AgentCard({ agent: x }: { agent: AgentView }) {
  const { network, config } = useNetwork();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<AgentCommand | null>(null);
  const command = useMutation({
    mutationFn: (cmd: AgentCommand) => agentsApi.command(x.id, cmd),
    onSuccess: () => { setConfirm(null); void queryClient.invalidateQueries({ queryKey: AGENTS_KEY }); },
  });
  const link = (kind: "address" | "tx", v: string) => explorerUrl(kind, v, network, config.data?.rpcUrl);
  const wallet = link("address", x.wallet);
  const last = x.lastActions[0], error = x.lastErrors[0];
  const commands: AgentCommand[] = x.operator === "active" ? ["pause", "stop"] : x.operator === "paused" ? ["resume", "stop"] : ["resume"];
  return (
    <article className={c.card} aria-label={x.label}>
      <h3 className={c.title}>{x.label} <Tag tone={TONE[x.state]}>{STATE[x.state]}</Tag></h3>
      <p className={c.purpose}>{x.purpose}</p>
      {x.blockedReason && x.state === "blocked" && <p className={c.reason}>Blocked: {x.blockedReason}.</p>}
      <dl className={s.facts}>
        <Fact label="Wallet">{wallet ? <a href={wallet} target="_blank" rel="noreferrer">{shortAddress(x.wallet)}</a> : shortAddress(x.wallet)}</Fact>
        <Fact label="SOL"><Num>{amount(x.sol, (v) => sol(v))}</Num></Fact>
        <Fact label="Wallet USDC"><Num>{amount(x.walletUsdc, (v) => usdc(v))}</Num></Fact>
        <Fact label="Equity (USDC)"><Num>{amount(x.equity, (v) => usdc(v))}</Num></Fact>
        <Fact label="Position">{x.position ? (x.position.side === "flat" ? "Flat" : <><Num>{units(BigInt(x.position.qty))}</Num> units {x.position.side}</>) : "–"}</Fact>
        <Fact label={<Term definition={x.pnlBasis}>P&amp;L today / since start</Term>}><Num>{signedUsdc(x.pnlToday)}</Num> / <Num>{signedUsdc(x.pnlSinceStart)}</Num></Fact>
        <Fact label="Resting orders">{x.orders.length === 0 ? "None" : x.orders.map((o) => `${o.side === "bid" ? "Bid" : "Ask"} ${units(BigInt(o.qty))} at ${price(BigInt(o.price))}`).join(", ")}</Fact>
      </dl>
      {last && <LogLine label="Last action" entry={last} link={link} />}
      {error && <LogLine label="Last error" entry={error} link={link} />}
      <div className={c.buttons}>
        {commands.map((cmd) => (
          <Button key={cmd} size="sm" variant={cmd === "stop" ? "danger" : "secondary"} onClick={() => setConfirm(cmd)}>{COMMAND_TEXT[cmd].label}</Button>
        ))}
      </div>
      <ConfigForm agent={x} />
      <Dialog open={confirm !== null} onOpenChange={(o) => !command.isPending && !o && setConfirm(null)} title={confirm ? COMMAND_TEXT[confirm].title : ""}
        description={confirm ? `${x.label}: ${COMMAND_TEXT[confirm].text}` : ""}>
        {command.isError && <p className={a.problem} role="alert">{describeRefusal(command.error)}</p>}
        <div className={a.actions}>
          <Button onClick={() => setConfirm(null)} disabled={command.isPending}>Cancel</Button>
          <Button variant={confirm === "stop" ? "danger" : "primary"} loading={command.isPending} onClick={() => confirm && command.mutate(confirm)}>
            {confirm ? COMMAND_TEXT[confirm].label : ""}
          </Button>
        </div>
      </Dialog>
    </article>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={s.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function LogLine({ label, entry, link }: { label: string; entry: AgentView["lastActions"][number]; link: (kind: "tx", v: string) => string | null }) {
  const sig = entry.signatures?.[0], href = sig ? link("tx", sig) : null;
  return (
    <p className={c.log}>
      {label}, {fullTime(Date.parse(entry.at))}: {entry.what}
      {entry.error ? ` (${entry.error})` : ""}
      {href && <> · <a href={href} target="_blank" rel="noreferrer">transaction</a></>}
    </p>
  );
}

/** Configuration within the agent's bounds; the agents check the bounds again and refuse anything outside them. */
function ConfigForm({ agent: x }: { agent: AgentView }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const value = (k: string) => draft[k] ?? String(x.config[k]);
  const changed = Object.fromEntries(Object.keys(x.config).filter((k) => draft[k] !== undefined && draft[k] !== String(x.config[k])).map((k) => [k, Number(draft[k])]));
  const valid = Object.values(changed).every((v) => Number.isSafeInteger(v));
  const save = useMutation({
    mutationFn: () => agentsApi.configure(x.id, changed),
    onSuccess: () => { setDraft({}); void queryClient.invalidateQueries({ queryKey: AGENTS_KEY }); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (Object.keys(changed).length && valid) save.mutate(); };
  if (!open) return <div><Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Configuration</Button></div>;
  return (
    <form onSubmit={submit} aria-label={`Configuration of ${x.label}`}>
      <div className={c.config}>
        {Object.keys(x.config).map((k) => {
          const [lo, hi] = x.bounds[k] ?? [0, 0];
          return (
            <div key={k} className={c.field}>
              <label htmlFor={`${id}-${k}`} className={s.label}>{k} ({lo}–{hi})</label>
              <input id={`${id}-${k}`} className={s.input} inputMode="numeric" value={value(k)} onChange={(e) => setDraft({ ...draft, [k]: e.target.value.replace(/[^\d]/g, "") })} />
            </div>
          );
        })}
      </div>
      {save.isError && <p className={a.problem} role="alert">{describeRefusal(save.error)}</p>}
      <div className={a.actions}>
        <Button onClick={() => { setDraft({}); setOpen(false); }} disabled={save.isPending}>Close</Button>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!Object.keys(changed).length || !valid}>Save</Button>
      </div>
    </form>
  );
}
