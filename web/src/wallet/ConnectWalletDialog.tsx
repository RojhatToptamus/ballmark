// Our own connect UI. Lists the browser test wallet (test networks only), then the Wallet Standard wallets the
// browser has. Selecting a wallet connects it (the provider runs with autoConnect).
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, type Wallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";
import { networkLabel } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { Dialog } from "../ui/Dialog";
import { TEST_WALLET_NAME } from "./TestWalletAdapter";
import { describeWalletError } from "./errors";
import { useWalletUi } from "./walletUi";
import s from "./ConnectWalletDialog.module.css";

export function ConnectWalletDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { wallets, select, connecting, connected, wallet } = useWallet();
  const { error } = useWalletUi();
  const { network } = useNetwork();
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (open && connected) onOpenChange(false);
  }, [open, connected, onOpenChange]);
  useEffect(() => {
    if (!open) setPicked(null);
  }, [open]);

  const available = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const test = available.find((w) => w.adapter.name === TEST_WALLET_NAME);
  const others = available.filter((w) => w !== test);
  const testNetwork = network?.kind === "test" ? networkLabel[network.name] : null;

  const choose = (w: Wallet) => {
    setPicked(w.adapter.name);
    select(w.adapter.name);
  };
  const busy = (w: Wallet) => connecting && (picked === w.adapter.name || wallet?.adapter.name === w.adapter.name);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Connect a wallet" description="Every trade is a transaction you sign. With a browser wallet, Ballmark never holds your keys. The test wallet is the exception: its key is stored by this app in this browser.">
      {error && picked && (
        <p className={s.error} role="alert">
          {describeWalletError(error)}
        </p>
      )}
      <ul className={s.list}>
        {test && (
          <li>
            <button type="button" className={s.option} onClick={() => choose(test)} disabled={connecting} aria-describedby="test-wallet-note">
              <img src={test.adapter.icon} alt="" width={32} height={32} className={s.icon} />
              <span className={s.name}>
                Test wallet for this browser
                <span id="test-wallet-note" className={s.note}>
                  {testNetwork} only. The key is stored in this browser, unencrypted.
                </span>
              </span>
              {busy(test) && <span className={s.status}>Connecting</span>}
            </button>
          </li>
        )}
        {others.map((w) => (
          <li key={w.adapter.name}>
            <button type="button" className={s.option} onClick={() => choose(w)} disabled={connecting}>
              <img src={w.adapter.icon} alt="" width={32} height={32} className={s.icon} />
              <span className={s.name}>{w.adapter.name}</span>
              {busy(w) && <span className={s.status}>Connecting</span>}
            </button>
          </li>
        ))}
      </ul>
      {others.length === 0 && (
        <p className={s.hint}>
          No browser wallet found. Install a Solana wallet that supports Wallet Standard, such as Phantom, Solflare or
          Backpack, then reload this page.
        </p>
      )}
    </Dialog>
  );
}
