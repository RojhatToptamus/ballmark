// The navbar's network control (DESIGN.md 10.1): the test network's name is always visible; a warning appears only
// when data is delayed or a service is down. A normal connection is not announced: no dot, no "Live". The panel
// explains the connection: network, RPC endpoint, slot, market service, indexer and the configuration check.
import { integer, shortAddress } from "../lib/format";
import { networkLabel } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { useHealth, useMarketState } from "../network/queries";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/Popover";
import { Warning } from "../ui/icons";
import { Skeleton } from "../ui/states";
import s from "./NetworkControl.module.css";

type Tone = "ok" | "warn" | "down" | "idle";
interface Status { tone: Tone; short: string; text: string; detail?: string }

export function useConnectionStatus(): Status {
  const { config, rpcError } = useNetwork();
  const state = useMarketState();
  const health = useHealth();
  if (config.isPending) return { tone: "idle", short: "Connecting", text: "Connecting to the market service" };
  if (!config.data) return { tone: "down", short: "Offline", text: "The market service does not answer", detail: config.error?.message };
  if (rpcError) return { tone: "down", short: "Offline", text: "The RPC node does not answer", detail: rpcError.message };
  if (state.isError)
    return state.data
      ? { tone: "warn", short: "Delayed", text: "Market data is delayed", detail: state.error.message }
      : { tone: "down", short: "Offline", text: "Market data is unavailable", detail: state.error.message };
  if (health.data && !health.data.ok)
    return { tone: "warn", short: "Delayed", text: "The market service reports a problem", detail: health.data.guardian.lastError ?? health.data.indexer.lastError ?? undefined };
  if (state.isPending) return { tone: "idle", short: "Connecting", text: "Reading market data" };
  return { tone: "ok", short: "Live", text: "Live" };
}

const host = (url: string | undefined) => {
  if (!url) return "—";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function NetworkControl() {
  const { network, config, chainCheck } = useNetwork();
  const status = useConnectionStatus();
  const health = useHealth().data;
  const slot = useMarketState().data?.slot;
  const name = network?.kind === "test" ? networkLabel[network.name] : config.data ? (config.data.cluster === "devnet" ? "Devnet" : config.data.cluster === "localnet" ? "Localnet" : "Custom network") : "Network";
  const alert = status.tone === "warn" || status.tone === "down";
  const indexerLag = health?.indexer.lagSlots;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={s.trigger} data-alert={alert} data-tone={status.tone} aria-label={`${name}, test network. ${status.text}. Connection details`}>
          {/* A problem shows an icon in its color and names the state in words, so color is never the only signal. The
              control is the first of the navbar's right-hand group, so it grows to the left and moves nothing. */}
          {alert && <Warning className={s.alertIcon} />}
          {alert && <span className={s.state}>{status.short}</span>}
          {/* Until the configuration names the network, one placeholder holds the place of the name. */}
          {config.isPending && network === null ? <Skeleton width="6ch" className={s.nameSkeleton} /> : <span className={s.name}>{name}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent label="Connection">
        <div className={s.panel}>
          <div>
            <p className={s.title}>{name}</p>
            <p className={s.note}>Test network. Test USDC has no value.</p>
          </div>
          <dl className={s.rows}>
            <div>
              <dt>Status</dt>
              <dd className={alert ? s.warnText : undefined}>{status.text}</dd>
            </div>
            {status.detail && (
              <div className={s.detail}>
                <dt className="visually-hidden">Cause</dt>
                <dd>{status.detail}</dd>
              </div>
            )}
            <div>
              <dt>Slot</dt>
              <dd className="num">{slot !== undefined ? integer(slot) : "—"}</dd>
            </div>
            <div>
              <dt>RPC endpoint</dt>
              <dd title={config.data?.rpcUrl}>{host(config.data?.rpcUrl)}</dd>
            </div>
            <div>
              <dt>Market service</dt>
              <dd>{health ? (health.guardian.lastError ? "Reports an error" : "Running") : "—"}</dd>
            </div>
            <div>
              <dt>Indexer</dt>
              <dd className="num">{indexerLag == null ? "—" : indexerLag === 0 ? "Up to date" : `${integer(indexerLag)} slots behind`}</dd>
            </div>
            <div>
              <dt>Configuration</dt>
              <dd>{chainCheck ? (chainCheck.ok ? "Matches the chain" : "Does not match the chain") : "Not checked yet"}</dd>
            </div>
            {config.data && (
              <div>
                <dt>Market</dt>
                <dd title={config.data.market.address}>{shortAddress(config.data.market.address)}</dd>
              </div>
            )}
          </dl>
        </div>
      </PopoverContent>
    </Popover>
  );
}
