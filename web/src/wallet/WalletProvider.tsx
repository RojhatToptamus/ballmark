// Wallet connection. Wallet Standard wallets are detected by @solana/wallet-adapter-react; on a local validator
// and on devnet the browser test wallet is added. The connect UI is our own (ConnectWalletDialog).
import { type Adapter, type WalletError } from "@solana/wallet-adapter-base";
import { ConnectionContext, type ConnectionContextState, WalletProvider as AdapterWalletProvider } from "@solana/wallet-adapter-react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { useNetwork } from "../network/NetworkProvider";
import { ConnectWalletDialog } from "./ConnectWalletDialog";
import { SigningPrompt } from "./SigningPrompt";
import { TestWalletAdapter } from "./TestWalletAdapter";
import { WALLET_STORAGE_KEY, WalletUiContext } from "./walletUi";

export function WalletProvider({ children }: { children: ReactNode }) {
  const { connection, network } = useNetwork();
  const testName = network?.kind === "test" && network.testWallet ? network.name : null;
  const testWallet = useMemo(() => (testName ? new TestWalletAdapter(`ballmark.testWallet.${testName}`) : null), [testName]);
  const wallets = useMemo<Adapter[]>(() => (testWallet ? [testWallet] : []), [testWallet]);

  const [open, setOpen] = useState(false);
  const [error, setError] = useState<WalletError | null>(null);
  const openConnect = useCallback(() => {
    setError(null);
    setOpen(true);
  }, []);
  const onError = useCallback((e: WalletError) => setError(e), []);

  // The adapter library reads the connection only to tell a mobile wallet which cluster it is on. Until /config
  // has answered there is no connection; the empty value matches the library's own default.
  const connectionValue = useMemo(() => (connection ? { connection } : ({} as ConnectionContextState)), [connection]);
  const ui = useMemo(() => ({ openConnect, testWallet, error }), [openConnect, testWallet, error]);

  return (
    <ConnectionContext.Provider value={connectionValue}>
      <AdapterWalletProvider wallets={wallets} autoConnect localStorageKey={WALLET_STORAGE_KEY} onError={onError}>
        <WalletUiContext.Provider value={ui}>
          {children}
          <ConnectWalletDialog open={open} onOpenChange={setOpen} />
          {testWallet && <SigningPrompt wallet={testWallet} />}
        </WalletUiContext.Provider>
      </AdapterWalletProvider>
    </ConnectionContext.Provider>
  );
}
