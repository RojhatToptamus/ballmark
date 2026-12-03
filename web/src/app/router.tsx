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
      { path: "markets/:marketId", element: <MarketPage /> },
      { path: "portfolio", lazy: () => import("../pages/PortfolioPage").then((m) => ({ Component: m.PortfolioPage })) },
      { path: "transfers", lazy: () => import("../pages/TransfersPage").then((m) => ({ Component: m.TransfersPage })) },
      { path: "transfers/:id", lazy: () => import("../pages/TransferPage").then((m) => ({ Component: m.TransferPage })) },
      { path: "admin", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminPage })) },
      // Development only: the controls gallery used for state screenshots.
      ...(import.meta.env.DEV ? [{ path: "dev/controls", lazy: () => import("../dev/ControlsGallery").then((m) => ({ Component: m.ControlsGallery })) }] : []),
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
