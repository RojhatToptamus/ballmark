// The states before a page may render: a refused deployment (mainnet, a pinned-program mismatch, an unsafe API
// address), the configuration check against the chain, and the identification of the network. Nothing renders and
// nothing is signed until the network is a test network and the check passed.
import type { ReactNode } from "react";
import { CONFIG_MISMATCH, useNetwork } from "../network/NetworkProvider";
import { PageMessage } from "../ui/PageMessage";

export function PageGate({ apiProblem, children }: { apiProblem: string | null; children: ReactNode }) {
  const { network, config, rpcError, mismatch, chainCheck, chainCheckError } = useNetwork();
  if (network?.kind === "mainnet")
    return (
      <PageMessage title="This app runs only on test networks">
        This deployment points at Solana mainnet. Ballmark is a prototype with test USDC and unaudited programs, so the app
        does not connect to mainnet.
      </PageMessage>
    );
  if (apiProblem || mismatch) return <PageMessage title="This deployment is refused">{apiProblem ?? mismatch}</PageMessage>;
  if (chainCheck && !chainCheck.ok)
    return (
      <PageMessage title={CONFIG_MISMATCH}>
        <p>The market service names accounts that the chain does not confirm. The app shows no market data and signs nothing.</p>
        <ul>
          {chainCheck.problems.map((p) => (
            <li key={p}>{p.charAt(0).toUpperCase() + p.slice(1)}.</li>
          ))}
        </ul>
      </PageMessage>
    );
  // Without the configuration there is no RPC endpoint and nothing can be signed; the pages show their own state.
  if (config.data && network === null)
    return rpcError ? (
      <PageMessage title="Network not identified">The RPC node does not answer, so the app cannot confirm that this is a test network. Trading stays off until it answers. This page retries by itself.</PageMessage>
    ) : (
      <PageMessage busy>Identifying the network</PageMessage>
    );
  if (config.data && network?.kind === "test" && chainCheck === null)
    return chainCheckError ? (
      <PageMessage title="Deployment not checked">The RPC node did not answer the check of this deployment against the chain. Trading stays off until it answers. This page retries by itself.</PageMessage>
    ) : (
      <PageMessage busy>Checking this deployment against the chain</PageMessage>
    );
  return <>{children}</>;
}
