// Self-service transfer fees on the operator page (GET and POST /admin/demo-transfers): the switch, what it does, the
// fixed limits and the usage against them. Only a market of a fictional player can turn it on. Every change is in
// the guardian's audit log with the operator's name and the time.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNetwork } from "../network/NetworkProvider";
import { type ReactNode, useId, useState } from "react";
import { api } from "../lib/api";
import { describeRefusal } from "../lib/failure";
import { fullTime } from "../lib/format";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Num } from "../ui/Num";
import { Failure, Loading } from "../ui/states";
import { Tag } from "../ui/Tag";
import a from "./AdminPage.module.css";
import s from "./pages.module.css";

const eth = (wei: string) => (Number(BigInt(wei)) / 1e18).toFixed(4);

/** A market's self-service switch with its limits and usage (operator session needed). */
export function useDemoTransfers(market: string | null) {
  return useQuery({ queryKey: ["demo-transfers", market], queryFn: ({ signal }) => api.demoTransfers(market, signal), refetchInterval: 30_000 });
}

export function DemoTransfersSection() {
  const id = useId();
  const queryClient = useQueryClient();
  const { market } = useNetwork();
  const KEY = ["demo-transfers", market];
  const state = useDemoTransfers(market);
  const [confirm, setConfirm] = useState(false);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.setDemoTransfers(market, enabled),
    onSuccess: (next) => { setConfirm(false); queryClient.setQueryData(KEY, next); void queryClient.invalidateQueries({ queryKey: ["config"] }); },
  });
  const x = state.data;
  return (
    <section className={s.section} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={s.sectionTitle}>Self-service transfer fees</h2>
      {x ? (
        <>
          <p className={a.hint}>
            While this is on, the guardian submits every transfer proposal on this market to UMA itself, with the operator's bond and gas. If nobody
            disputes it within the challenge period, the mark walks to the proposed fee: every open position in the market gains or loses, and positions
            below their margin are liquidated. Anybody can also assert a fee on the contract directly; these limits do not apply to that.
          </p>
          <dl className={s.facts}>
            <Fact label="State">{x.active ? <Tag tone="warning">On</Tag> : <Tag>Off</Tag>}{!x.fictional && " Not available: the player is not fictional."}{x.fictional && !x.relay && " The guardian has no EVM connection."}</Fact>
            <Fact label="Last change">{x.changedAt ? `${fullTime(Date.parse(x.changedAt))} by ${x.changedBy}` : "Never changed"}</Fact>
            <Fact label="Submissions, last 24 hours"><Num>{String(x.usage.submissions24h)}</Num> of <Num>{String(x.limits.maxPerDay)}</Num></Fact>
            <Fact label="Network fees, last 24 hours (ETH)"><Num>{eth(x.usage.weiSpent24h)}</Num> of <Num>{eth(x.limits.maxWeiPerDay)}</Num></Fact>
            <Fact label="Bonds posted on UMA"><Num>{String(x.usage.openBonds)}</Num> of <Num>{String(x.limits.maxOpenBonds)}</Num></Fact>
            <Fact label="Fee band">{x.limits.minFeeBps / 10_000} to {x.limits.maxFeeBps / 10_000} times the mark, one fee at a time, {x.limits.cooldownSeconds / 60} minutes after a fixing</Fact>
          </dl>
          <div className={s.row}>
            {x.enabled ? (
              <Button variant="secondary" onClick={() => setConfirm(true)}>Turn off</Button>
            ) : (
              <Button variant="primary" disabled={!x.fictional} onClick={() => setConfirm(true)}>Turn on</Button>
            )}
          </div>
          <Dialog open={confirm} onOpenChange={(o) => !toggle.isPending && setConfirm(o)} title={x.enabled ? "Turn self-service transfer fees off?" : "Turn self-service transfer fees on?"}
            description={x.enabled
              ? "New proposals then wait for an operator decision again. Claims already on UMA continue."
              : "Visitors can then start a transfer fee on this market. A fee that nobody disputes moves the mark, and with it every open position in the market."}>
            {toggle.isError && <p className={a.problem} role="alert">{describeRefusal(toggle.error)}</p>}
            <div className={a.actions}>
              <Button onClick={() => setConfirm(false)} disabled={toggle.isPending}>Cancel</Button>
              <Button variant={x.enabled ? "secondary" : "primary"} loading={toggle.isPending} onClick={() => toggle.mutate(!x.enabled)}>{x.enabled ? "Turn off" : "Turn on"}</Button>
            </div>
          </Dialog>
        </>
      ) : state.isError ? (
        <Failure title="Self-service settings unavailable" error={state.error} />
      ) : (
        <Loading />
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={s.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

