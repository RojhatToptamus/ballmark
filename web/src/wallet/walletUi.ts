// Wallet UI state shared by the provider, the connect dialog and every "Connect wallet" action. A module of its
// own, so that the provider and the dialog do not import each other.
import type { WalletError } from "@solana/wallet-adapter-base";
import { createContext, useContext } from "react";
import type { TestWalletAdapter } from "./TestWalletAdapter";

export interface WalletUi {
  /** Opens the connect dialog. */
  openConnect: () => void;
  /** The test wallet adapter, when the current network allows it. */
  testWallet: TestWalletAdapter | null;
  /** The last error reported by a wallet, cleared when the dialog opens. */
  error: WalletError | null;
}

export const WalletUiContext = createContext<WalletUi | null>(null);

export function useWalletUi(): WalletUi {
  const v = useContext(WalletUiContext);
  if (!v) throw new Error("useWalletUi outside WalletProvider");
  return v;
}
