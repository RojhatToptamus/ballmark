import { createBrowserRouter } from "react-router";
import { MarketPage } from "../market/MarketPage";
import { AdminPage } from "../pages/AdminPage";
import { NotFoundPage, RouteErrorPage } from "../pages/NotFoundPage";
import { PortfolioPage } from "../pages/PortfolioPage";
import { TransferPage } from "../pages/TransferPage";
import { TransfersPage } from "../pages/TransfersPage";
import { AppShell } from "./AppShell";

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <MarketPage /> },
      { path: "portfolio", element: <PortfolioPage /> },
      { path: "transfers", element: <TransfersPage /> },
      { path: "transfers/:id", element: <TransferPage /> },
      { path: "admin", element: <AdminPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
