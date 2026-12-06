// The app frame (DESIGN.md 10.1 to 10.3): navbar, page, footer. The navbar keeps the test network visible on every
// page and every width; the network control explains the connection and turns into a warning only when data is
// delayed or the service is down. Pages render only after the network is identified and the configuration is
// checked against the chain.
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import * as RadixDialog from "@radix-ui/react-dialog";
import { DisclosureLink } from "../disclosure/RiskDisclosure";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Lockup } from "../identity/Logo";
import { apiAddressProblem } from "../lib/api";
import { Button } from "../ui/Button";
import { Close, MenuIcon } from "../ui/icons";
import { OutageProvider, useOutage } from "../network/outage";
import { RegionBoundary } from "../ui/RegionBoundary";
import { Delayed } from "../ui/states";
import { WalletButton } from "../wallet/WalletButton";
import { CreditsLink } from "./Credits";
import { NetworkControl } from "./NetworkControl";
import { PageGate } from "./PageGate";
import { ThemeToggle } from "./ThemeToggle";
import s from "./AppShell.module.css";

const NAV = [
  { to: "/", label: "Markets", match: (p: string) => p === "/" || p.startsWith("/markets") },
  { to: "/portfolio", label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") },
  { to: "/transfers", label: "Transfers", match: (p: string) => p.startsWith("/transfers") },
  { to: "/docs", label: "Docs", match: (p: string) => p.startsWith("/docs") },
];

/** The documentation needs no network: it renders even when the RPC node or the guardian does not answer. */
const ungated = (pathname: string) => pathname === "/docs" || pathname.startsWith("/docs/");

export function AppShell() {
  const { pathname } = useLocation();
  const phone = useMediaQuery("(width < 48rem)");
  return (
    <OutageProvider>
    <div className={s.shell}>
      <a href="#content" className={s.skip}>
        Skip to content
      </a>
      <header className={s.header}>
        <div className={s.headerInner}>
          <Link to="/" className={s.brand} aria-label="Ballmark, markets">
            <Lockup collapse />
          </Link>
          {!phone && (
            <nav className={s.nav} aria-label="Main">
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} className={s.navLink} aria-current={n.match(pathname) ? "page" : undefined} data-active={n.match(pathname)}>
                  {n.label}
                </NavLink>
              ))}
            </nav>
          )}
          <div className={s.tools}>
            <NetworkControl />
            {!phone && <ThemeToggle />}
            <WalletButton compact={phone} />
            {phone && <MobileMenu pathname={pathname} />}
          </div>
        </div>
      </header>
      <main id="content" className={s.main} tabIndex={-1}>
        {ungated(pathname) ? (
          <RegionBoundary name="This page">
            <Outlet />
          </RegionBoundary>
        ) : (
          <>
          {/* The documentation reads no market data, so only the gated pages explain an outage. */}
          <OutageNotice />
          <PageGate apiProblem={apiAddressProblem}>
            <RegionBoundary key={pathname} name="This page">
              <div className={s.route}>
                <Outlet />
              </div>
            </RegionBoundary>
          </PageGate>
          </>
        )}
      </main>
      <footer className={s.footer}>
        <div className={s.footerInner}>
          <p>Test network. Test USDC has no value.</p>
          <FooterLinks />
        </div>
      </footer>
    </div>
    </OutageProvider>
  );
}

/**
 * The one explanation of an outage (DESIGN.md 0.8). Every region that reads from the market service or the RPC node
 * fails at the same time; they keep their last values and leave the explanation to this notice.
 */
function OutageNotice() {
  const outage = useOutage();
  if (!outage) return null;
  return (
    <div className={s.outage}>
      <Delayed>
        {outage === "service"
          ? "The market service is not answering. Market data shows its last update and refreshes when the service answers again."
          : "The test network's RPC node is not answering. Balances and positions show their last update and refresh when it answers again."}
      </Delayed>
    </div>
  );
}

function FooterLinks() {
  return (
    <ul className={s.footerLinks}>
      <li>
        <Link to="/docs" className={s.quietLink}>
          Docs
        </Link>
      </li>
      <li>
        <DisclosureLink />
      </li>
      <li>
        <CreditsLink />
      </li>
      <li>
        {/* The Lightweight Charts license asks for attribution and a link; the chart itself shows no logo. */}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className={s.quietLink}>
          Charts by TradingView
        </a>
      </li>
    </ul>
  );
}

/** Phones: navigation, theme and the footer links in a drawer from the right. */
function MobileMenu({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  return (
    <RadixDialog.Root open={open} onOpenChange={setOpen}>
      <RadixDialog.Trigger asChild>
        <Button variant="ghost" icon aria-label="Menu">
          <MenuIcon />
        </Button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={s.drawerScrim} />
        <RadixDialog.Content className={s.drawer} aria-describedby={undefined}>
          <div className={s.drawerHead}>
            <RadixDialog.Title className={s.drawerTitle}>Menu</RadixDialog.Title>
            <RadixDialog.Close asChild>
              <Button variant="ghost" icon aria-label="Close menu">
                <Close />
              </Button>
            </RadixDialog.Close>
          </div>
          <nav aria-label="Main" className={s.drawerNav}>
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className={s.drawerLink} aria-current={n.match(pathname) ? "page" : undefined} data-active={n.match(pathname)}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className={s.drawerRow}>
            <span>Theme</span>
            <ThemeToggle />
          </div>
          <div className={s.drawerFoot}>
            <p>Test network. Test USDC has no value.</p>
            <FooterLinks />
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
