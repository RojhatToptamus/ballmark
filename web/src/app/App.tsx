import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router/dom";
import { DisclosureProvider } from "../disclosure/RiskDisclosure";
import { FundsProvider } from "../market/Funds";
import { NetworkProvider } from "../network/NetworkProvider";
import { TxProvider } from "../tx/TxProvider";
import { TipProvider } from "../ui/Tip";
import { WalletProvider } from "../wallet/WalletProvider";
import { router } from "./router";
import { ThemeProvider } from "./theme";

// Live data polls on its own interval, so a failed read is not retried in between: the next poll is the retry.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 1_000 } } });

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TipProvider>
          <NetworkProvider>
            <WalletProvider>
              <TxProvider>
                <DisclosureProvider>
                  <FundsProvider>
                    <RouterProvider router={router} />
                  </FundsProvider>
                </DisclosureProvider>
              </TxProvider>
            </WalletProvider>
          </NetworkProvider>
        </TipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
