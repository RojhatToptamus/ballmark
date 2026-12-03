import type { WalletError } from "@solana/wallet-adapter-base";

/** One plain sentence for a wallet error. */
export function describeWalletError(e: WalletError): string {
  const detail = e.message || (e.error instanceof Error ? e.error.message : "");
  if (/reject|denied|declined|cancel/i.test(detail)) return "The request was declined in the wallet.";
  switch (e.name) {
    case "WalletNotReadyError":
      return "This wallet is not available in this browser.";
    case "WalletConnectionError":
      return detail ? `The wallet could not connect: ${detail}` : "The wallet could not connect.";
    case "WalletTimeoutError":
      return "The wallet did not answer in time.";
    default:
      return detail || "The wallet reported an error.";
  }
}
