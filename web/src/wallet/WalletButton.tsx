// Header wallet control: "Connect wallet" when disconnected; the address and a menu when connected.
import { useWallet } from "@solana/wallet-adapter-react";
import { useReducer, useState } from "react";
import { explorerUrl } from "../lib/network";
import { shortAddress } from "../lib/format";
import { useNetwork } from "../network/NetworkProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ChevronDown } from "../ui/icons";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../ui/Menu";
import { TEST_WALLET_NAME } from "./TestWalletAdapter";
import { TestWalletIcon } from "./TestWalletIcon";
import { useWalletUi } from "./walletUi";
import s from "./WalletButton.module.css";

export function WalletButton() {
  const { publicKey, wallet, connecting, disconnect } = useWallet();
  const { openConnect, testWallet } = useWalletUi();
  const { network, config } = useNetwork();
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // The setting lives in the adapter; re-render after changing it.
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  if (!publicKey || !wallet) {
    return (
      <Button variant="primary" onClick={openConnect} loading={connecting}>
        Connect wallet
      </Button>
    );
  }

  const address = publicKey.toBase58();
  const isTest = wallet.adapter.name === TEST_WALLET_NAME;
  const explorer = explorerUrl("address", address, network, config.data?.rpcUrl);

  const copy = async (e: Event) => {
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const resetTestWallet = () => {
    setConfirmReset(false);
    testWallet?.renewKey();
  };

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className={s.trigger} aria-label={`Wallet ${address}`}>
            {isTest ? <TestWalletIcon size={20} /> : <img src={wallet.adapter.icon} alt="" width={20} height={20} className={s.icon} />}
            <span className={s.address}>{shortAddress(address)}</span>
            <ChevronDown />
          </button>
        </MenuTrigger>
        <MenuContent>
          <MenuLabel>{isTest ? "Test wallet for this browser" : wallet.adapter.name}</MenuLabel>
          <p className={s.full}>{address}</p>
          {isTest && testWallet && !testWallet.persistent && (
            <p className={s.warn}>This browser does not keep the key: it is lost when you close this tab, with access to its test funds.</p>
          )}
          {isTest && testWallet?.keptUnreadable && <p className={s.warn}>A stored key could not be read. It was kept aside, not overwritten, and a new key was created.</p>}
          <MenuItem onSelect={copy}>{copied ? "Address copied" : "Copy address"}</MenuItem>
          {explorer && (
            <MenuItem asChild>
              <a href={explorer} target="_blank" rel="noopener noreferrer">
                View on Solana Explorer
              </a>
            </MenuItem>
          )}
          <MenuSeparator />
          {isTest && testWallet && (
            <>
              <MenuCheckboxItem
                checked={testWallet.askBeforeSigning}
                onCheckedChange={(on) => {
                  testWallet.askBeforeSigning = on;
                  refresh();
                }}
              >
                Ask before signing
              </MenuCheckboxItem>
              <MenuItem onSelect={() => setConfirmReset(true)}>Delete test wallet key</MenuItem>
            </>
          )}
          <MenuItem onSelect={() => void disconnect()}>Disconnect</MenuItem>
        </MenuContent>
      </Menu>
      <Dialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Delete the test wallet key?"
        description="A new test wallet replaces it. The current key, and the test funds and trading account it holds, can no longer be used from this browser. This cannot be undone."
      >
        <div className={s.actions}>
          <Button variant="secondary" onClick={() => setConfirmReset(false)}>
            Keep this wallet
          </Button>
          <Button variant="short" onClick={() => void resetTestWallet()}>
            Delete key
          </Button>
        </div>
      </Dialog>
    </>
  );
}
