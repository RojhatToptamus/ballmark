// The sign-in dialog. On a test network it offers two choices: a test account, which is a key kept in this browser
// (the default and the primary action), or the user's own Solana wallet. The second choice lists the Wallet Standard
// wallets the browser has. Off a test network only the wallets are offered. Selecting one connects it (the provider
// runs with autoConnect).
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, type Wallet } from "@solana/wallet-adapter-react";
import { useEffect, useId, useState } from "react";
import { networkLabel } from "../lib/network";
import { useNetwork } from "../network/NetworkProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ArrowLeft } from "../ui/icons";
import { TEST_WALLET_NAME } from "./TestWalletAdapter";
import { describeWalletError } from "./errors";
import { useWalletUi } from "./walletUi";
import s from "./ConnectWalletDialog.module.css";

export function ConnectWalletDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { wallets, select, connecting, connected, wallet } = useWallet();
  const { error } = useWalletUi();
  const { network } = useNetwork();
  const [picked, setPicked] = useState<string | null>(null);
  const [showWallets, setShowWallets] = useState(false);
  const ids = { test: useId(), own: useId() };

  useEffect(() => {
    if (open && connected) onOpenChange(false);
  }, [open, connected, onOpenChange]);
  useEffect(() => {
    if (open) return;
    setPicked(null);
    setShowWallets(false);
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
    <Dialog open={open} onOpenChange={onOpenChange} title="Sign in" description="Every trade is a transaction you sign. Your key stays in this browser or in your wallet, never on a Ballmark server.">
      {error && picked && (
        <p className={s.error} role="alert">
          {describeWalletError(error)}
        </p>
      )}
      {test && !showWallets ? (
        <>
          <div className={s.choices}>
            <div className={s.choice}>
              <Button variant="primary" size="lg" block onClick={() => choose(test)} disabled={connecting} loading={busy(test)} aria-describedby={ids.test}>
                Continue with a test account
              </Button>
              <p id={ids.test} className={s.choiceNote}>
                No wallet needed. The account is kept in this browser.
              </p>
            </div>
            <div className={s.choice}>
              <Button variant="secondary" size="lg" block onClick={() => setShowWallets(true)} disabled={connecting} aria-describedby={ids.own}>
                Use my Solana wallet
              </Button>
              <p id={ids.own} className={s.choiceNote}>
                Phantom, Solflare, Backpack or another Solana wallet.
              </p>
            </div>
          </div>
          <p className={s.hint}>
            The test account is a key that this browser stores without encryption. It works on {testNetwork} only and holds
            only test funds.
          </p>
        </>
      ) : (
        <>
          {test && (
            <Button variant="ghost" size="sm" className={s.back} onClick={() => setShowWallets(false)} disabled={connecting}>
              <ArrowLeft />
              Back
            </Button>
          )}
          {others.length > 0 && (
          <ul className={s.list} aria-label="Solana wallets in this browser">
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
          )}
          {others.length === 0 && (
            <p className={s.empty}>
              No Solana wallet found in this browser. Install a wallet that supports Wallet Standard, such as Phantom,
              Solflare or Backpack, then reload this page.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
