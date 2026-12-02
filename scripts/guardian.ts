// Run the guardian service against an existing deployment. Usage: ADMIN_TOKEN=... pnpm guardian
import crypto from "crypto";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { loadDeployment } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, DATA, GUARDIAN, IS_LOCAL, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { startApi } from "../src/guardian/api.ts";

const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL);
const g = new Guardian(new Chain(RPC, admin), loadDeployment(), admin, new AdminApprovalOracle(DATA), DATA);
const token = process.env.ADMIN_TOKEN ?? crypto.randomBytes(16).toString("hex");
startApi(g, GUARDIAN.apiPort, token);
g.start();
console.log(`guardian running for "${g.d.player}" on ${RPC}; API http://127.0.0.1:${GUARDIAN.apiPort}; admin token ${process.env.ADMIN_TOKEN ? "(from ADMIN_TOKEN)" : token}`);
