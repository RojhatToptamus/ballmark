// Configuration check of the guardian (GUARDIAN_CHECK_CONFIG=1 pnpm guardian): loads and checks what the service
// needs at start, without starting anything and without sending a transaction. It prints one line per check with its
// name and the outcome, never an error text: the texts can name values (an endpoint, a path, a key fragment). Every
// module that reads the configuration is imported inside its check, so that an error there is caught too.
import fs from "fs";

type Check = { name: string; run: () => Promise<boolean | void>; needsDeployment?: boolean };

/** Whether `url` answers every call with a result (HTTP 200, no JSON-RPC error), one call at a time. */
async function answers(url: string, calls: { method: string; params: unknown[] }[]): Promise<boolean> {
  for (const c of calls) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...c }) });
    const j = res.ok ? await res.json() as { result?: unknown; error?: unknown } : null;
    if (!j || j.error !== undefined || j.result === undefined) return false;
  }
  return true;
}

/** Runs the checks in order and returns the exit code: 0 when all passed, 1 otherwise. A check that the ones before
 *  it make impossible is reported as not run. */
export async function checkConfig(print: (line: string) => void = (l) => console.log(l)): Promise<number> {
  let failed = 0;
  let cfg: typeof import("../config.ts") | null = null;
  let deployment: import("../deployment.ts").Deployment | null = null;
  const checks: Check[] = [
    { name: "environment (SOLANA_CLUSTER, SOLANA_RPC_URL and the numeric settings)", run: async () => { cfg = await import("../config.ts"); } },
    { name: "PUBLIC_RPC_URL (required off localnet)", run: async () => cfg!.PUBLIC_RPC !== null },
    { name: "operator account (ADMIN_USER, ADMIN_PASSWORD_HASH)", run: async () => { await (await import("./auth.ts")).operatorFromEnv(process.env, cfg!.IS_LOCAL); } },
    { name: "admin keypair (ADMIN_KEYPAIR: present, mode 600)", run: async () => {
      // on localnet the service creates a missing keypair; the check creates nothing
      if (cfg!.IS_LOCAL && !fs.existsSync(cfg!.ADMIN_KEYPAIR)) return;
      (await import("../chain.ts")).loadAdminKeypair(cfg!.ADMIN_KEYPAIR, cfg!.IS_LOCAL);
    } },
    { name: "deployment record (BALLMARK_DATA) with an on-chain oracle", run: async () => {
      deployment = (await import("../deployment.ts")).loadDeployment();
      return deployment.oracle !== null;
    } },
    { name: "READ_RPC_URL, when set, answers the account reads it serves (getSlot, getMultipleAccounts)", needsDeployment: true, run: async () => {
      if (!cfg!.READ_RPC) return;
      return await answers(cfg!.READ_RPC, [
        { method: "getSlot", params: [{ commitment: "confirmed" }] },
        { method: "getMultipleAccounts", params: [[deployment!.market.toBase58()], { commitment: "confirmed", encoding: "base64" }] },
      ]);
    } },
    { name: "EVM relay (EVM_RPC_URL, EVM_PRIVATE_KEY, TRANSFER_FEE_ORACLE: all or none; the contract of the market's feed)", needsDeployment: true, run: async () => {
      const o = cfg!.ORACLE, set = [o.evmRpc, o.evmPrivateKey, o.transferFeeOracle].filter(Boolean).length;
      if (set === 0) return;
      if (set !== 3) return false;
      const { Wallet, zeroPadValue } = await import("ethers");
      new Wallet(o.evmPrivateKey!);
      return zeroPadValue(o.transferFeeOracle!, 32).slice(2).toLowerCase() === deployment!.oracle!.emitterAddress.toLowerCase();
    } },
  ];
  for (const [i, c] of checks.entries()) {
    // every check after the first needs the loaded configuration; some also need the deployment record
    if ((i > 0 && !cfg) || (c.needsDeployment && !deployment)) { print(`not run  ${c.name}`); failed++; continue; }
    let ok: boolean;
    try { ok = (await c.run()) !== false; } catch { ok = false; }
    print(`${ok ? "ok      " : "FAILED  "} ${c.name}`);
    if (!ok) failed++;
  }
  print(failed ? `configuration check: ${failed} of ${checks.length} checks did not pass` : `configuration check: all ${checks.length} checks passed`);
  return failed ? 1 : 0;
}
