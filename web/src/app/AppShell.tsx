// The app frame (DESIGN.md 10.1 to 10.3): navbar, page, footer. The navbar keeps the test network visible on every
// page and every width; the network control explains the connection and turns into a warning only when data is
// delayed or the service is down. Pages render only after the network is identified and the configuration is
// checked against the chain.
import { useEffect, useRef, useState } from "react";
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
import { Segmented } from "../ui/Segmented";
import { Delayed } from "../ui/states";
import { WalletButton } from "../wallet/WalletButton";
import { CreditsLink } from "./Credits";
import { NetworkControl } from "./NetworkControl";
import { PageGate } from "./PageGate";
import { type Theme, useTheme } from "./theme";
import { ThemeToggle } from "./ThemeToggle";
import s from "./AppShell.module.css";

/** A claim's page (/markets/:slug/transfers/:id) lives under its market but belongs to the Transfers section. */
const claimPage = (p: string) => /^\/markets\/[^/]+\/transfers\//.test(p);
const NAV = [
  { to: "/", label: "Markets", match: (p: string) => p === "/" || (p.startsWith("/markets") && !claimPage(p)) },
  { to: "/portfolio", label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") },
  { to: "/transfers", label: "Transfers", match: (p: string) => p === "/transfers" || claimPage(p) },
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

/** The footer's links, all in one quiet style. The phone menu leaves out Docs, which it already lists with the pages. */
function FooterLinks({ docs = true }: { docs?: boolean }) {
  return (
    <ul className={s.footerLinks}>
      {docs && (
        <li>
          <Link to="/docs" className={s.quietLink}>
            Docs
          </Link>
        </li>
      )}
      <li>
        <DisclosureLink quiet />
      </li>
      <li>
        <CreditsLink quiet />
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

/**
 * Phones: the menu opens under a copy of the navbar, so the logo, the network, the wallet and the button stay where
 * they were and the menu button becomes the close button in the same place. Below it: the pages as rows (the selected
 * one filled, as in the documentation's page list), the theme as a segmented control, and the footer's notice and
 * links. It is a modal dialog: focus moves to the current page, stays inside, Esc closes and focus returns to the menu
 * button. Nothing on the page moves.
 */
function MobileMenu({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const { theme, toggle } = useTheme();
  const current = useRef<HTMLAnchorElement>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={setOpen}>
      <RadixDialog.Trigger asChild>
        <Button variant="ghost" icon aria-label="Menu">
          <MenuIcon />
        </Button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={s.sheetScrim} />
        <RadixDialog.Content
          className={s.sheet}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            if (!current.current) return;
            e.preventDefault();
            current.current.focus();
          }}
        >
          <RadixDialog.Title className="visually-hidden">Menu</RadixDialog.Title>
          <div className={s.sheetBar}>
            <div className={s.headerInner}>
              <Link to="/" className={s.brand} aria-label="Ballmark, markets">
                <Lockup collapse />
              </Link>
              <div className={s.tools}>
                <NetworkControl />
                <WalletButton compact />
                <RadixDialog.Close asChild>
                  <Button variant="ghost" icon aria-label="Close menu">
                    <Close />
                  </Button>
                </RadixDialog.Close>
              </div>
            </div>
          </div>
          <div className={s.sheetBody}>
            <nav aria-label="Main" className={s.sheetNav}>
              {NAV.map((n) => {
                const active = n.match(pathname);
                return (
                  <NavLink key={n.to} ref={active ? current : undefined} to={n.to} className={s.sheetLink} aria-current={active ? "page" : undefined} data-active={active}>
                    {n.label}
                  </NavLink>
                );
              })}
            </nav>
            <div className={s.sheetRow}>
              <span className={s.sheetLabel}>Theme</span>
              <Segmented<Theme>
                size="sm"
                label="Theme"
                value={theme}
                onChange={(next) => next !== theme && toggle()}
                options={[
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
              />
            </div>
            <div className={s.sheetFoot}>
              <p>Test network. Test USDC has no value.</p>
              <FooterLinks docs={false} />
            </div>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
