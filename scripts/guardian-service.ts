// The guardian service: one guardian loop per market record (src/deployment.ts loadDeployments) and one HTTP API for
// all of them; started by scripts/guardian.ts (pnpm guardian).
// The operator account comes from ADMIN_USER and ADMIN_PASSWORD_HASH (pnpm admin:hash); off localnet the guardian
// does not start without them. On localnet a test account may give ADMIN_PASSWORD instead of the hash.
import { redactUrls } from "../src/redact.ts";
import { Chain, guardianFailover, loadAdminKeypair } from "../src/chain.ts";
import { loadDeployments, MARKETS_DIR } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, DATA, GUARDIAN, IS_LOCAL, ORACLE, PUBLIC_RPC, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle, type UmaLink } from "../src/guardian/transfer-oracle.ts";
import { EvmOracle } from "../src/oracle/evm.ts";
import { WormholescanSource } from "../src/oracle/wormhole.ts";
import { deliverFee } from "../src/oracle/deliver.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { startApi } from "../src/guardian/api.ts";
import { operatorFromEnv } from "../src/guardian/auth.ts";
import { setStopHandler } from "../src/guardian/lock.ts";

const operator = await operatorFromEnv(process.env, IS_LOCAL);
if (!PUBLIC_RPC) throw new Error("set PUBLIC_RPC_URL: off localnet, GET /config must not publish the guardian's own RPC endpoint, which can carry a private API key");
// The loop, the keeper, the cranks, the faucet and their transactions: SOLANA_RPC_URL, then READ_RPC_URL, then
// LAST_RESORT_RPC_URL, each step after 3 errors within 60 s, back when a higher endpoint answers its probe. The indexer and
// the API reads have their own failovers (guardian.ts, api.ts). Switches are logged by level, never by URL.
const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin, undefined, guardianFailover("main", "loop")), deployments = loadDeployments();
if (!deployments.length) throw new Error(`no market record in ${MARKETS_DIR}; run "pnpm bootstrap" or "pnpm markets:create" first`);
chain.keepLog = false; // a long-running service keeps no in-memory transaction list
const evmConnected = !!(ORACLE.evmRpc && ORACLE.evmPrivateKey);
if (!evmConnected) console.log("no EVM connection (EVM_RPC_URL, EVM_PRIVATE_KEY): the guardian submits and relays no transfer fees; a fee that somebody else relays is still carried out");
const guardians = deployments.map((d) => {
  if (!d.oracle) throw new Error(`market ${d.slug} has a key as oracle authority; the guardian runs markets with the on-chain oracle only`);
  // The relay of a market talks to the contract that the market's feed accepts (fixed when the market was created).
  const oracle = d.oracle;
  let link: UmaLink | null = null;
  // eslint-disable-next-line prefer-const -- the relay's deliver refers to the guardian, created below
  let g: Guardian;
  if (evmConnected) link = { evm: new EvmOracle(ORACLE.evmRpc!, `0x${oracle.emitterAddress.slice(24)}`, ORACLE.evmPrivateKey!), vaas: new WormholescanSource(ORACLE.wormholescan),
    emitterChain: oracle.emitterChain, deliver: (vaa) => g.serialized(() => deliverFee(chain, oracle, vaa)), pollMs: ORACLE.evmPollMs, fromBlock: ORACLE.evmFromBlock, confirmations: ORACLE.evmConfirmations };
  g = new Guardian(chain, d, admin, new UmaTransferOracle(DATA, d.market, link), DATA);
  return g;
});
const { apiHost: host, apiPort: port } = GUARDIAN;
// The faucet serves the one test-USDC mint of all markets; its grant records live in the first market's store.
const api = startApi(guardians, { host, port, operator, publicRpc: PUBLIC_RPC, faucet: new Faucet(chain, deployments[0], admin, DATA, guardians[0].store) });
for (const g of guardians) g.start();
// Graceful stop on SIGTERM (systemd stop and restart) and SIGINT: refuse new API requests, let the running tick, an
// opening, a fee delivery, a submission to UMA and other running requests finish, then exit. After
// GUARDIAN_STOP_TIMEOUT_MS the process exits anyway: the next start continues from the data directory and the chain
// (pnpm test:oracle-recovery, pnpm test:recovery). A second signal exits at once.
setStopHandler(async (signal) => {
  const t0 = Date.now(), deadline = t0 + GUARDIAN.stopTimeoutMs;
  console.log(`[guardian] ${signal}: stopping; new API requests are refused, running work gets up to ${GUARDIAN.stopTimeoutMs} ms`);
  const [requests, ...works] = await Promise.all([api.drain(deadline), ...guardians.map((g) => g.drain(deadline))]);
  const work = works.every(Boolean);
  for (const g of guardians) { g.stop(); g.store.close(); }
  const ms = Date.now() - t0;
  if (requests && work) console.log(`[guardian] stopped cleanly after ${ms} ms`);
  else console.log(`[guardian] stop timeout after ${ms} ms with ${[requests ? "" : "API requests", work ? "" : "guardian work"].filter(Boolean).join(" and ")} still running; the next start continues from the data directory and the chain`);
  return 0;
});
console.log(`guardian running for ${deployments.map((d) => `"${d.player.name}" (${d.slug})`).join(", ")} on ${redactUrls(RPC)}; API http://${host}:${port}; operator account ${operator ? "configured" : "not configured"}`);
