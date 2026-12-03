import { createBrowserRouter } from "react-router";
import { MarketPage } from "../market/MarketPage";
import { NotFoundPage, RouteErrorPage } from "../pages/NotFoundPage";
import { AppShell } from "./AppShell";

// The market page ships with the app; the other pages load when first visited.
export const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <MarketPage /> },
      { path: "portfolio", lazy: () => import("../pages/PortfolioPage").then((m) => ({ Component: m.PortfolioPage })) },
      { path: "transfers", lazy: () => import("../pages/TransfersPage").then((m) => ({ Component: m.TransfersPage })) },
      { path: "transfers/:id", lazy: () => import("../pages/TransferPage").then((m) => ({ Component: m.TransferPage })) },
      { path: "admin", lazy: () => import("../pages/AdminPage").then((m) => ({ Component: m.AdminPage })) },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
