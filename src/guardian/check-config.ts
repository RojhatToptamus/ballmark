// Configuration check of the guardian (GUARDIAN_CHECK_CONFIG=1 pnpm guardian): loads and checks what the service
// needs at start, without starting anything and without sending a transaction. It prints one line per check with its
// name and the outcome, never an error text: the texts can name values (an endpoint, a path, a key fragment). Every
// module that reads the configuration is imported inside its check, so that an error there is caught too.
import fs from "fs";

type Check = { name: string; run: () => Promise<boolean | void>; needsDeployment?: boolean };

/** The result of one call to `url`, or undefined for an error (HTTP, JSON-RPC, network). */
async function call(url: string, method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = res.ok ? await res.json() as { result?: unknown; error?: unknown } : null;
  return j && j.error === undefined ? j.result : undefined;
}
/** Whether a failover endpoint answers getSlot and, on devnet, returns the devnet genesis hash. */
async function servesCluster(url: string, cfg: typeof import("../config.ts")): Promise<boolean> {
  const genesis = await call(url, "getGenesisHash");
  if (typeof genesis !== "string" || (cfg.CLUSTER === "devnet" && genesis !== cfg.GENESIS.devnet)) return false;
  return typeof await call(url, "getSlot", [{ commitment: "confirmed" }]) === "number";
}

/** Runs the checks in order and returns the exit code: 0 when all passed, 1 otherwise. A check that the ones before
 *  it make impossible is reported as not run. */
export async function checkConfig(print: (line: string) => void = (l) => console.log(l)): Promise<number> {
  let failed = 0;
  let cfg: typeof import("../config.ts") | null = null;
  let deployments: import("../deployment.ts").Deployment[] | null = null;
  const checks: Check[] = [
    { name: "environment (SOLANA_CLUSTER, SOLANA_RPC_URL and the numeric settings)", run: async () => { cfg = await import("../config.ts"); } },
    { name: "PUBLIC_RPC_URL (required off localnet)", run: async () => cfg!.PUBLIC_RPC !== null },
    { name: "operator account (ADMIN_USER, ADMIN_PASSWORD_HASH)", run: async () => { await (await import("./auth.ts")).operatorFromEnv(process.env, cfg!.IS_LOCAL); } },
    { name: "admin keypair (ADMIN_KEYPAIR: present, mode 600)", run: async () => {
      // on localnet the service creates a missing keypair; the check creates nothing
      if (cfg!.IS_LOCAL && !fs.existsSync(cfg!.ADMIN_KEYPAIR)) return;
      (await import("../chain.ts")).loadAdminKeypair(cfg!.ADMIN_KEYPAIR, cfg!.IS_LOCAL);
    } },
    { name: "market records (BALLMARK_DATA), each with an on-chain oracle", run: async () => {
      deployments = (await import("../deployment.ts")).loadDeployments();
      return deployments.length > 0 && deployments.every((d) => d.oracle !== null);
    } },
    { name: "READ_RPC_URL, when set, serves this cluster (genesis hash) and answers getSlot", run: async () => { if (cfg!.READ_RPC) return await servesCluster(cfg!.READ_RPC, cfg!); } },
    { name: "LAST_RESORT_RPC_URL, when set, serves this cluster (genesis hash) and answers getSlot", run: async () => { if (cfg!.LAST_RESORT_RPC) return await servesCluster(cfg!.LAST_RESORT_RPC, cfg!); } },
    { name: "EVM relay (EVM_RPC_URL, EVM_PRIVATE_KEY: both or none)", run: async () => {
      const o = cfg!.ORACLE, set = [o.evmRpc, o.evmPrivateKey].filter(Boolean).length;
      if (set === 0) return;
      if (set !== 2) return false;
      new (await import("ethers")).Wallet(o.evmPrivateKey!);
    } },
  ];
  for (const [i, c] of checks.entries()) {
    // every check after the first needs the loaded configuration; some also need the market records
    if ((i > 0 && !cfg) || (c.needsDeployment && !deployments)) { print(`not run  ${c.name}`); failed++; continue; }
    let ok: boolean;
    try { ok = (await c.run()) !== false; } catch { ok = false; }
    print(`${ok ? "ok      " : "FAILED  "} ${c.name}`);
    if (!ok) failed++;
  }
  print(failed ? `configuration check: ${failed} of ${checks.length} checks did not pass` : `configuration check: all ${checks.length} checks passed`);
  return failed ? 1 : 0;
}
