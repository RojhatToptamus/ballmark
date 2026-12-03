// Wallet connection. Wallet Standard wallets are detected by @solana/wallet-adapter-react; on a local validator
// and on devnet the browser test wallet is added. The connect UI is our own (ConnectWalletDialog).
import { type Adapter, type WalletError } from "@solana/wallet-adapter-base";
import { ConnectionContext, type ConnectionContextState, WalletProvider as AdapterWalletProvider } from "@solana/wallet-adapter-react";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useNetwork } from "../network/NetworkProvider";
import { ConnectWalletDialog } from "./ConnectWalletDialog";
import { TestWalletAdapter } from "./TestWalletAdapter";

interface WalletUi {
  /** Opens the connect dialog. */
  openConnect: () => void;
  /** The test wallet adapter, when the current network allows it. */
  testWallet: TestWalletAdapter | null;
  /** The last error reported by a wallet, cleared when the dialog opens. */
  error: WalletError | null;
}

const WalletUiContext = createContext<WalletUi | null>(null);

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
      <AdapterWalletProvider wallets={wallets} autoConnect localStorageKey="ballmark.wallet" onError={onError}>
        <WalletUiContext.Provider value={ui}>
          {children}
          <ConnectWalletDialog open={open} onOpenChange={setOpen} />
        </WalletUiContext.Provider>
      </AdapterWalletProvider>
    </ConnectionContext.Provider>
  );
}

export function useWalletUi(): WalletUi {
  const v = useContext(WalletUiContext);
  if (!v) throw new Error("useWalletUi outside WalletProvider");
  return v;
}
