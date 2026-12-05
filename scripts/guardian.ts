// Run the guardian service against an existing deployment. Usage: ADMIN_TOKEN=$(openssl rand -hex 32) pnpm guardian
// Without ADMIN_TOKEN the guardian uses the token in data/admin-token.<cluster>, and creates that file (mode 600) with
// a random token if it does not exist. The token is never printed.
import { redactUrls } from "../src/redact.ts";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { loadDeployment } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, GUARDIAN, IS_LOCAL, ORACLE, PUBLIC_RPC, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle, type UmaLink } from "../src/guardian/transfer-oracle.ts";
import { EvmOracle } from "../src/oracle/evm.ts";
import { WormholescanSource } from "../src/oracle/wormhole.ts";
import { deliverFee } from "../src/oracle/deliver.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { checkAdminToken, startApi } from "../src/guardian/api.ts";
import { setStopHandler } from "../src/guardian/lock.ts";

function adminToken(): { token: string; source: string } {
  if (process.env.ADMIN_TOKEN !== undefined) return { token: checkAdminToken(process.env.ADMIN_TOKEN), source: "ADMIN_TOKEN" };
  const file = path.join(DATA, `admin-token.${CLUSTER}`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  }
  return { token: checkAdminToken(fs.readFileSync(file, "utf8").trim()), source: `${file} (mode 600)` };
}

const { token, source } = adminToken();
if (!PUBLIC_RPC) throw new Error("set PUBLIC_RPC_URL: off localnet, GET /config must not publish the guardian's own RPC endpoint, which can carry a private API key");
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin), d = loadDeployment();
chain.keepLog = false; // a long-running service keeps no in-memory transaction list
if (!d.oracle) throw new Error("this deployment's market has a key as oracle authority; the guardian runs markets with the on-chain oracle only");
// The relay needs an EVM endpoint, an EVM account for gas and bonds, and the contract the market's feed listens to.
let link: UmaLink | null = null;
// eslint-disable-next-line prefer-const -- the relay's deliver refers to the guardian, created below
let g: Guardian;
if (ORACLE.evmRpc && ORACLE.evmPrivateKey && ORACLE.transferFeeOracle) {
  const evm = new EvmOracle(ORACLE.evmRpc, ORACLE.transferFeeOracle, ORACLE.evmPrivateKey), oracle = d.oracle;
  if (evm.emitter.toString("hex") !== oracle.emitterAddress) throw new Error(`TRANSFER_FEE_ORACLE is ${ORACLE.transferFeeOracle}, but the market's feed accepts messages from 0x${oracle.emitterAddress.slice(24)} only`);
  link = { evm, vaas: new WormholescanSource(ORACLE.wormholescan), emitterChain: oracle.emitterChain, deliver: (vaa) => g.serialized(() => deliverFee(chain, oracle, vaa)), pollMs: ORACLE.evmPollMs, fromBlock: ORACLE.evmFromBlock, confirmations: ORACLE.evmConfirmations };
} else console.log("no EVM connection (EVM_RPC_URL, EVM_PRIVATE_KEY, TRANSFER_FEE_ORACLE): the guardian submits and relays no transfer fees; a fee that somebody else relays is still carried out");
g = new Guardian(chain, d, admin, new UmaTransferOracle(DATA, d.market, link), DATA);
const { apiHost: host, apiPort: port } = GUARDIAN;
const api = startApi(g, { host, port, adminToken: token, publicRpc: PUBLIC_RPC, faucet: new Faucet(chain, d, admin, DATA, g.store) });
g.start();
// Graceful stop on SIGTERM (systemd stop and restart) and SIGINT: refuse new API requests, let the running tick, an
// opening, a fee delivery, a submission to UMA and other running requests finish, then exit. After
// GUARDIAN_STOP_TIMEOUT_MS the process exits anyway: the next start continues from the data directory and the chain
// (pnpm test:oracle-recovery, pnpm test:recovery). A second signal exits at once.
setStopHandler(async (signal) => {
  const t0 = Date.now(), deadline = t0 + GUARDIAN.stopTimeoutMs;
  console.log(`[guardian] ${signal}: stopping; new API requests are refused, running work gets up to ${GUARDIAN.stopTimeoutMs} ms`);
  const [requests, work] = await Promise.all([api.drain(deadline), g.drain(deadline)]);
  g.stop();
  g.store.close();
  const ms = Date.now() - t0;
  if (requests && work) console.log(`[guardian] stopped cleanly after ${ms} ms`);
  else console.log(`[guardian] stop timeout after ${ms} ms with ${[requests ? "" : "API requests", work ? "" : "guardian work"].filter(Boolean).join(" and ")} still running; the next start continues from the data directory and the chain`);
  return 0;
});
console.log(`guardian running for "${d.player.name}" on ${redactUrls(RPC)}; API http://${host}:${port}; admin token from ${source}`);
