// The app frame (DESIGN.md 10.1 to 10.3): navbar, page, footer. The navbar keeps the test network visible on every
// page and every width; the network control explains the connection and turns into a warning only when data is
// delayed or the service is down. Pages render only after the network is identified and the configuration is
// checked against the chain.
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import * as RadixDialog from "@radix-ui/react-dialog";
import { DisclosureLink } from "../disclosure/RiskDisclosure";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Lockup } from "../identity/Logo";
import { apiAddressProblem } from "../lib/api";
import { usdc } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { useTradingAccounts, useUserSnapshot } from "../network/queries";
import { Button } from "../ui/Button";
import { Close, MenuIcon } from "../ui/icons";
import { Num } from "../ui/Num";
import { RegionBoundary } from "../ui/RegionBoundary";
import { WalletButton } from "../wallet/WalletButton";
import { CreditsLink } from "./Credits";
import { NetworkControl } from "./NetworkControl";
import { PageGate } from "./PageGate";
import { ThemeToggle } from "./ThemeToggle";
import s from "./AppShell.module.css";
import { AnimatedNumber } from "../ui/AnimatedNumber";

const NAV = [
  { to: "/", label: "Markets", match: (p: string) => p === "/" || p.startsWith("/markets") },
  { to: "/portfolio", label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") },
  { to: "/transfers", label: "Transfers", match: (p: string) => p.startsWith("/transfers") },
];

export function AppShell() {
  const { pathname } = useLocation();
  const phone = useMediaQuery("(width < 48rem)");
  return (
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
            {!phone && <AccountSummary />}
            <NetworkControl />
            {!phone && <ThemeToggle />}
            <WalletButton compact={phone} />
            {phone && <MobileMenu pathname={pathname} />}
          </div>
        </div>
      </header>
      <main id="content" className={s.main} tabIndex={-1}>
        <PageGate apiProblem={apiAddressProblem}>
          <RegionBoundary key={pathname} name="This page">
            <div className={s.route}>
              <Outlet />
            </div>
          </RegionBoundary>
        </PageGate>
      </main>
      <footer className={s.footer}>
        <div className={s.footerInner}>
          <p>Test network. Test USDC has no value.</p>
          <FooterLinks />
        </div>
      </footer>
    </div>
  );
}

function FooterLinks() {
  return (
    <ul className={s.footerLinks}>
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
      <li>
        <Link to="/admin" className={s.quietLink}>
          Operator
        </Link>
      </li>
    </ul>
  );
}

/** Equity of the connected wallet's trading account, from the chain snapshot. Hidden without a trading account. */
function AccountSummary() {
  const { publicKey } = useWallet();
  const accounts = useTradingAccounts(publicKey).data;
  const snap = useUserSnapshot(publicKey).data;
  const wide = useMediaQuery("(width >= 64rem)");
  if (!wide) return null;
  // The slot keeps its width without a trading account, so the readout appears without moving the other tools.
  if (!publicKey || !accounts?.portfolio) return <span className={s.equitySlot} aria-hidden="true" />;
  const pf = snap?.portfolio;
  return (
    <Link to="/portfolio" className={`${s.equitySlot} ${s.equity}`} aria-label={pf ? `Equity ${usdc(pf.equity)} USDC, open portfolio` : "Open portfolio"}>
      <span className={s.equityLabel}>Equity</span>
      <span className={s.equityValue}>{pf ? <AnimatedNumber text={usdc(pf.equity)} value={pf.equity} /> : <span className={s.equityPending}>—</span>} USDC</span>
    </Link>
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
