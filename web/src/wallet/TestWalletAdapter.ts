// A wallet whose key lives in this browser's localStorage. Offered only on a local validator and on devnet
// (see lib/network.ts), shown as a "test account" everywhere in the interface, and resettable. Anyone with access to
// this browser profile can read the key, which is acceptable only because test-network funds have no value.
// With "Ask before signing" on, every signature waits for the user's answer in an approval prompt, as a browser
// wallet's own prompt would. The prompt belongs to this app's page, so it is a convenience, not a security control.
import {
  BaseSignerWalletAdapter, isVersionedTransaction, WalletNotConnectedError, type WalletName, WalletReadyState,
  WalletSignTransactionError,
} from "@solana/wallet-adapter-base";
import { Keypair, type PublicKey, type Transaction, type TransactionVersion, type VersionedTransaction } from "@solana/web3.js";

export const TEST_WALLET_NAME = "Test wallet" as WalletName<"Test wallet">;

/** Kept per browser, for every network. Off unless the user turns it on. */
const ASK_KEY = "ballmark.testWallet.askBeforeSigning";

/** Shows a transaction to the user; resolves true if they approve signing it. */
export type SigningApprover = (tx: Transaction | VersionedTransaction) => Promise<boolean>;

const ICON = `data:image/svg+xml;base64,${btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#e9efe9"/><circle cx="16" cy="16" r="6" fill="none" stroke="#2c3a31" stroke-width="2"/></svg>',
)}`;

export class TestWalletAdapter extends BaseSignerWalletAdapter<"Test wallet"> {
  readonly name = TEST_WALLET_NAME;
  readonly url = window.location.origin;
  readonly icon = ICON;
  readonly supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set<TransactionVersion>(["legacy", 0]);

  private keypair: Keypair | null = null;
  private busy = false;
  private ask = readAsk();
  /** False when the browser refused localStorage: the key then lasts only until the tab closes. */
  persistent = true;
  /** The approval prompt, registered by the app while it is mounted. */
  approver: SigningApprover | null = null;

  constructor(private readonly storageKey: string) {
    super();
  }

  get publicKey(): PublicKey | null {
    return this.keypair?.publicKey ?? null;
  }
  get connecting(): boolean {
    return this.busy;
  }
  get readyState(): WalletReadyState {
    return WalletReadyState.Installed;
  }

  async connect(): Promise<void> {
    if (this.keypair || this.busy) return;
    this.busy = true;
    try {
      this.keypair = this.load() ?? this.create();
      this.emit("connect", this.keypair.publicKey);
    } finally {
      this.busy = false;
    }
  }

  async disconnect(): Promise<void> {
    if (!this.keypair) return;
    this.keypair = null;
    this.emit("disconnect");
  }

  get askBeforeSigning(): boolean {
    return this.ask;
  }
  set askBeforeSigning(on: boolean) {
    this.ask = on;
    try {
      if (on) localStorage.setItem(ASK_KEY, "1");
      else localStorage.removeItem(ASK_KEY);
    } catch {
      // Storage unavailable: the choice lasts until the page reloads.
    }
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    const kp = this.keypair;
    if (!kp) throw new WalletNotConnectedError();
    if (this.ask) {
      if (!this.approver) throw new WalletSignTransactionError("Ask before signing is on, but the approval prompt is not available.");
      if (!(await this.approver(tx))) throw new WalletSignTransactionError("Declined in the test wallet.");
      // Disconnected or replaced while the prompt was open.
      if (this.keypair !== kp) throw new WalletNotConnectedError();
    }
    if (isVersionedTransaction(tx)) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  }

  /**
   * Replaces the key with a new one and stays connected with it. The old key is deleted from this browser; funds held
   * by it stay with it. The wallet provider takes the new address from the "connect" event.
   */
  renewKey(): void {
    try {
      localStorage.removeItem(this.storageKey);
    } catch {
      // Storage unavailable: nothing was stored.
    }
    this.keypair = this.create();
    this.emit("connect", this.keypair.publicKey);
  }

  /** Set when a stored key could not be read: it was kept under `${storageKey}.unreadable`, not overwritten. */
  keptUnreadable = false;

  private load(): Keypair | null {
    let raw: string | null;
    try {
      raw = localStorage.getItem(this.storageKey);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
      if (bytes.length === 64) return Keypair.fromSecretKey(bytes);
    } catch {
      // Not base64: handled below.
    }
    // An unreadable key may still hold funds for someone who can repair it: keep it aside instead of overwriting it.
    try {
      if (localStorage.getItem(`${this.storageKey}.unreadable`) === null) localStorage.setItem(`${this.storageKey}.unreadable`, raw);
      this.keptUnreadable = true;
    } catch {
      // Storage unavailable.
    }
    return null;
  }

  private create(): Keypair {
    const kp = Keypair.generate();
    try {
      localStorage.setItem(this.storageKey, btoa(String.fromCharCode(...kp.secretKey)));
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
    return kp;
  }
}

function readAsk(): boolean {
  try {
    return localStorage.getItem(ASK_KEY) === "1";
  } catch {
    return false;
  }
}
