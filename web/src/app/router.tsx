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
    children: [
      { index: true, element: <MarketsPage /> },
      { path: "markets", element: <Navigate to="/" replace /> },
      { path: "markets/:marketId", element: <MarketPage /> },
      { path: "portfolio", lazy: () => import("../pages/PortfolioPage").then((m) => ({ Component: m.PortfolioPage })) },
      { path: "transfers", lazy: () => import("../pages/TransfersPage").then((m) => ({ Component: m.TransfersPage })) },
      { path: "transfers/:id", lazy: () => import("../pages/TransferPage").then((m) => ({ Component: m.TransferPage })) },
      { path: "admin", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminPage })) },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
