import { createBrowserRouter, Navigate } from "react-router";
import { MarketPage } from "../market/MarketPage";
import { MarketsPage } from "../markets/MarketsPage";
import { NotFoundPage, RouteErrorPage } from "../pages/NotFoundPage";
import { AppShell } from "./AppShell";

// The markets index and the market page ship with the app; the other pages load when first visited.
export const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    // A lazy page opened directly loads its code first; the frame appears with it, so nothing renders twice.
    HydrateFallback: () => null,
    children: [
      { index: true, element: <MarketsPage /> },
      { path: "markets", element: <Navigate to="/" replace /> },
      { path: "markets/:slug", element: <MarketPage /> },
      { path: "markets/:slug/transfers/:id", lazy: () => import("../pages/TransferPage").then((m) => ({ Component: m.TransferPage })) },
      { path: "portfolio", lazy: () => import("../pages/PortfolioPage").then((m) => ({ Component: m.PortfolioPage })) },
      { path: "transfers", lazy: () => import("../pages/TransfersPage").then((m) => ({ Component: m.TransfersPage })) },
      // The documentation: one chunk for all seven pages. AppShell renders it without PageGate.
      {
        path: "docs",
        lazy: () => import("../docs/routes").then((m) => ({ Component: m.DocsLayout })),
        children: [
          { index: true, lazy: () => import("../docs/routes").then((m) => ({ Component: m.Overview })) },
          { path: "get-started", lazy: () => import("../docs/routes").then((m) => ({ Component: m.GetStarted })) },
          { path: "trading", lazy: () => import("../docs/routes").then((m) => ({ Component: m.Trading })) },
          { path: "liquidation", lazy: () => import("../docs/routes").then((m) => ({ Component: m.Liquidation })) },
          { path: "transfer-fees", lazy: () => import("../docs/routes").then((m) => ({ Component: m.TransferFees })) },
          { path: "protocol", lazy: () => import("../docs/routes").then((m) => ({ Component: m.Protocol })) },
          { path: "reference", lazy: () => import("../docs/routes").then((m) => ({ Component: m.Reference })) },
        ],
      },
      // The operator's pages: each shows the sign-in form until the operator's session is open.
      { path: "admin", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminPage })) },
      { path: "admin/markets/:slug", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminMarketPage })) },
      { path: "admin/proposals/:slug/:id", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminProposalPage })) },
      // Development only: the controls gallery used for state screenshots.
      ...(import.meta.env.DEV ? [{ path: "dev/controls", lazy: () => import("../dev/ControlsGallery").then((m) => ({ Component: m.ControlsGallery })) }] : []),
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
