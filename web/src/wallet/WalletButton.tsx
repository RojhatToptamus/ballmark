// The navbar's wallet control (DESIGN.md 10.1). Signed out: "Sign in". Signed in: the account's badge and short
// address (on phones the badge alone), which opens the account menu: the account, its balances read from chain, the
// funds actions, the test faucet and the wallet settings. While a wallet from an earlier visit reconnects, a skeleton
// of the connected button's size holds the slot, so the navbar does not show "Sign in" first.
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useReducer, useState } from "react";
import { shortAddress, sol, usdc } from "../lib/format";
import { explorerUrl } from "../lib/network";
import { useFaucet } from "../market/faucet";
import { useFunds } from "../market/Funds";
import { useNetwork } from "../network/NetworkProvider";
import { useUserSnapshot } from "../network/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ChevronDown, External } from "../ui/icons";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../ui/Menu";
import { Num } from "../ui/Num";
import { AnimatedNumber } from "../ui/AnimatedNumber";
import { AddressBadge } from "../identity/Avatar";
import { TEST_WALLET_NAME } from "./TestWalletAdapter";
import { hasStoredWallet, useWalletUi } from "./walletUi";
import s from "./WalletButton.module.css";

/**
 * A wallet from an earlier visit is reconnecting. The test wallet exists only once the network is identified, so until
 * then the stored wallet may still appear; after that, the adapter reconnects to a ready wallet at once. A failed
 * reconnection clears the stored name, which ends this state.
 */
function restoring(readyState: WalletReadyState | undefined, networkKnown: boolean): boolean {
  if (!hasStoredWallet()) return false;
  if (!networkKnown) return true;
  return readyState === WalletReadyState.Installed || readyState === WalletReadyState.Loadable;
}

export function WalletButton({ compact = false }: { compact?: boolean }) {
  const { publicKey, wallet, connecting, disconnect } = useWallet();
  const { openConnect, testWallet } = useWalletUi();
  const { network, config, rpcError } = useNetwork();
  const snap = useUserSnapshot(publicKey).data;
  const openFunds = useFunds();
  const faucet = useFaucet(publicKey);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // The setting lives in the adapter; re-render after changing it.
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  if (!publicKey && restoring(wallet?.readyState, network !== null || config.isError || rpcError != null)) {
    return <span className={`${s.skeleton} ${compact ? s.compact : s.wide}`} role="status" aria-label="Reconnecting your wallet"><span className={s.skeletonBadge} />{!compact && <span className={s.skeletonText} />}</span>;
  }

  if (!publicKey || !wallet) {
    return (
      <Button variant="primary" className={compact ? undefined : s.connect} onClick={openConnect} loading={connecting}>
        Sign in
      </Button>
    );
  }

  const address = publicKey.toBase58();
  const isTest = wallet.adapter.name === TEST_WALLET_NAME;
  const explorer = explorerUrl("address", address, network, config.data?.rpcUrl);
  const pf = snap?.portfolio ?? null;
  const faucetOn = config.data?.faucet.enabled === true;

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

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className={`${s.trigger} ${compact ? s.compact : s.wide}`} aria-label={`Wallet ${address}`}>
            <AddressBadge address={address} size="sm" />
            {!compact && (
              <>
                <span className={s.address}>{shortAddress(address)}</span>
                <ChevronDown className={s.chevron} />
              </>
            )}
          </button>
        </MenuTrigger>
        <MenuContent className={s.menu}>
          <div className={s.account}>
            <AddressBadge address={address} size="md" />
            <div className={s.accountText}>
              <p className={s.accountAddress} title={address}>{shortAddress(address)}</p>
              <p className={s.accountKind}>{isTest ? "Test account in this browser" : wallet.adapter.name}</p>
            </div>
          </div>
          <div className={s.summary}>
            {pf && (
              <div className={s.lead}>
                <span className={s.leadLabel}>Equity</span>
                <span className={s.leadValue}>
                  <AnimatedNumber text={usdc(pf.equity)} value={pf.equity} /> <span className={s.unit}>USDC</span>
                </span>
              </div>
            )}
            <dl className={s.balances}>
              <div>
                <dt>Wallet</dt>
                <dd>{snap ? <><Num>{usdc(snap.usdc, "floor")}</Num> test USDC</> : "—"}</dd>
              </div>
              <div>
                <dt>SOL</dt>
                <dd>{snap ? <><Num>{sol(snap.lamports)}</Num> SOL</> : "—"}</dd>
              </div>
            </dl>
          </div>
          {isTest && testWallet && !testWallet.persistent && <p className={s.warn}>This browser does not keep the test account. It is lost when you close this tab, with its test funds.</p>}
          {isTest && testWallet?.keptUnreadable && <p className={s.warn}>A stored test account could not be read. It was kept aside, not overwritten, and a new test account was created.</p>}
          <MenuSeparator />
          <MenuItem disabled={!pf} onSelect={() => openFunds("deposit")}>Deposit test USDC</MenuItem>
          <MenuItem disabled={!pf || pf.withdrawable === 0n} onSelect={() => openFunds("withdraw")}>Withdraw test USDC</MenuItem>
          {faucetOn && <MenuItem disabled={faucet.isPending} onSelect={() => faucet.mutate()}>{faucet.isPending ? "Requesting test funds" : "Get test funds"}</MenuItem>}
          <MenuSeparator />
          <MenuItem onSelect={copy}>{copied ? "Address copied" : "Copy address"}</MenuItem>
          {explorer && (
            <MenuItem asChild>
              <a href={explorer} target="_blank" rel="noopener noreferrer">
                View on Solana Explorer
                <External className={s.itemIcon} />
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
              <MenuItem danger onSelect={() => setConfirmReset(true)}>
                Delete test account
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem onSelect={() => void disconnect()}>Sign out</MenuItem>
        </MenuContent>
      </Menu>
      <Dialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Delete the test account?"
        description="A new test account replaces it. Its key is deleted from this browser, so this browser can no longer use its test funds or its trading account. This cannot be undone."
      >
        <div className={s.actions}>
          <Button variant="secondary" onClick={() => setConfirmReset(false)}>
            Keep this account
          </Button>
          <Button
            variant="short"
            onClick={() => {
              setConfirmReset(false);
              testWallet?.renewKey();
            }}
          >
            Delete account
          </Button>
        </div>
      </Dialog>
    </>
  );
}
