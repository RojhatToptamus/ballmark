import { Link, NavLink, Outlet, useLocation } from "react-router";
import { DisclosureLink } from "../disclosure/RiskDisclosure";
import { apiAddressProblem } from "../lib/api";
import { integer } from "../lib/format";
import { networkLabel } from "../lib/network";
import { CONFIG_MISMATCH, useNetwork } from "../network/NetworkProvider";
import { useHealth, useMarketState } from "../network/queries";
import { ClusterBadge } from "../ui/Badge";
import { Num } from "../ui/Num";
import { RegionBoundary } from "../ui/RegionBoundary";
import { Tip } from "../ui/Tip";
import { Wordmark } from "../ui/Wordmark";
import { WalletButton } from "../wallet/WalletButton";
import { CreditsLink } from "./Credits";
import { ThemeMenu } from "./ThemeMenu";
import s from "./AppShell.module.css";

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? `${s.navLink} ${s.active}` : s.navLink);

export function AppShell() {
  const { network, config, rpcError, mismatch, chainCheck, chainCheckError } = useNetwork();
  const { pathname } = useLocation();
  return (
    <div className={s.shell}>
      <a href="#content" className={s.skip}>
        Skip to content
      </a>
      <header className={s.header}>
        <div className={s.headerInner}>
          <Link to="/" className={s.brand} aria-label="Ballmark market">
            <Wordmark />
          </Link>
          <nav className={s.nav} aria-label="Main">
            <NavLink to="/" end className={navClass}>
              Market
            </NavLink>
            <NavLink to="/portfolio" className={navClass}>
              Portfolio
            </NavLink>
            <NavLink to="/transfers" className={navClass}>
              Transfers
            </NavLink>
          </nav>
          <div className={s.badge}>{network?.kind === "test" && <ClusterBadge>{networkLabel[network.name]}</ClusterBadge>}</div>
          <div className={s.tools}>
            <ThemeMenu />
            <WalletButton />
          </div>
        </div>
      </header>
      <main id="content" className={s.main} tabIndex={-1}>
        {network?.kind === "mainnet" ? (
          <MainnetRefusal />
        ) : apiAddressProblem || mismatch ? (
          <div className={s.refusal}>
            <h1>This deployment is refused</h1>
            <p>{apiAddressProblem ?? mismatch}</p>
          </div>
        ) : chainCheck && !chainCheck.ok ? (
          <div className={s.refusal}>
            <h1>{CONFIG_MISMATCH}</h1>
            <p>The market service names accounts that the chain does not confirm, so this app shows no market data and signs nothing. The check found:</p>
            <ul className={s.problems}>
              {chainCheck.problems.map((p) => (
                <li key={p}>{p.charAt(0).toUpperCase() + p.slice(1)}.</li>
              ))}
            </ul>
          </div>
        ) : config.data && (network === null || (network.kind === "test" && chainCheck === null)) ? (
          // The pages and signing wait until the RPC endpoint's genesis hash identifies the network and the
          // configuration's accounts are checked against the chain. Without the configuration there is no endpoint and
          // nothing can be signed; the pages show their own unavailable state.
          <NetworkCheck failed={network === null ? rpcError !== null : chainCheckError !== null} step={network === null ? "network" : "deployment"} />
        ) : (
          <RegionBoundary key={pathname} name="This page">
            <Outlet />
          </RegionBoundary>
        )}
      </main>
      <StatusBar />
    </div>
  );
}

function NetworkCheck({ failed, step }: { failed: boolean; step: "network" | "deployment" }) {
  if (step === "deployment")
    return failed ? (
      <div className={s.refusal}>
        <h1>Deployment not checked</h1>
        <p>
          The RPC node did not answer the check of this deployment's accounts against the chain. Trading stays off
          until the node answers. This page updates by itself.
        </p>
      </div>
    ) : (
      <div className={s.refusal} aria-busy="true">
        <p>Checking this deployment against the chain.</p>
      </div>
    );
  return failed ? (
    <div className={s.refusal}>
      <h1>Network not identified</h1>
      <p>
        The RPC node did not answer, so this app cannot confirm that it is connected to a test network. Trading stays
        off until the node answers. This page updates by itself.
      </p>
    </div>
  ) : (
    <div className={s.refusal} aria-busy="true">
      <p>Checking which network this is.</p>
    </div>
  );
}

function MainnetRefusal() {
  return (
    <div className={s.refusal}>
      <h1>This app runs only on test networks</h1>
      <p>
        This deployment is configured for Solana mainnet. Ballmark is a test-network prototype with a
        test token and unaudited programs, so the app does not connect to mainnet.
      </p>
    </div>
  );
}

type Connection = { tone: "ok" | "warn" | "down" | "idle"; text: string; detail?: string };

function useConnectionStatus(): Connection {
  const { config, rpcError } = useNetwork();
  const state = useMarketState();
  const health = useHealth();
  if (config.isPending) return { tone: "idle", text: "Connecting" };
  if (!config.data) return { tone: "down", text: "Market service unavailable", detail: config.error?.message };
  if (rpcError) return { tone: "down", text: "Network unavailable", detail: rpcError.message };
  if (state.isError) return state.data ? { tone: "warn", text: "Market data delayed", detail: state.error.message } : { tone: "down", text: "Market data unavailable", detail: state.error.message };
  if (health.data && !health.data.ok) return { tone: "warn", text: "Market service degraded", detail: health.data.guardian.lastError ?? health.data.indexer.lastError ?? undefined };
  if (state.isPending) return { tone: "idle", text: "Connecting" };
  return { tone: "ok", text: "Live" };
}

function StatusBar() {
  const status = useConnectionStatus();
  const slot = useMarketState().data?.slot;
  const indicator = (
    <span className={s.status} data-tone={status.tone} tabIndex={status.detail ? 0 : undefined}>
      <span className={s.statusDot} aria-hidden="true" />
      {status.text}
    </span>
  );
  return (
    <footer className={s.statusBar}>
      <div className={s.statusInner}>
        <div className={s.statusLeft}>
          <span aria-live="polite">{status.detail ? <Tip content={status.detail}>{indicator}</Tip> : indicator}</span>
          {slot !== undefined && (
            <span className={s.slot}>
              Slot <Num>{integer(slot)}</Num>
            </span>
          )}
        </div>
        <div className={s.statusRight}>
          <span>Test-network prototype. Test USDC has no value.</span>
          <DisclosureLink />
          <CreditsLink />
          <Link to="/admin" className={s.operator}>
            Operator
          </Link>
        </div>
      </div>
    </footer>
  );
}
