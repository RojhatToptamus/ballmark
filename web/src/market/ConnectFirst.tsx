import { Empty } from "../ui/states";

/** Empty state of a region that needs a connected wallet. The header and the ticket offer the connection. */
export function ConnectFirst({ what }: { what: string }) {
  return <Empty title="No wallet connected">Connect a wallet to see {what}.</Empty>;
}
