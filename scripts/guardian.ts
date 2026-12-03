// Run the guardian service against an existing deployment. Usage: ADMIN_TOKEN=... pnpm guardian
import crypto from "crypto";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { loadDeployment } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, DATA, GUARDIAN, IS_LOCAL, PUBLIC_RPC, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { startApi } from "../src/guardian/api.ts";

const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin), d = loadDeployment();
chain.keepLog = false; // a long-running service keeps no in-memory transaction list
const g = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA);
const token = process.env.ADMIN_TOKEN ?? crypto.randomBytes(16).toString("hex");
const { apiHost: host, apiPort: port } = GUARDIAN;
startApi(g, { host, port, adminToken: token, publicRpc: PUBLIC_RPC, faucet: new Faucet(chain, d, admin, DATA, g.store) });
g.start();
console.log(`guardian running for "${d.player.name}" on ${RPC}; API http://${host}:${port}; admin token ${process.env.ADMIN_TOKEN ? "(from ADMIN_TOKEN)" : token}`);
