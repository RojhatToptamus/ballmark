// Run the guardian service against an existing deployment. Usage: ADMIN_TOKEN=$(openssl rand -hex 32) pnpm guardian
// Without ADMIN_TOKEN the guardian uses the token in data/admin-token.<cluster>, and creates that file (mode 600) with
// a random token if it does not exist. The token is never printed.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { loadDeployment } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, GUARDIAN, IS_LOCAL, PUBLIC_RPC, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { AdminApprovalOracle } from "../src/guardian/transfer-oracle.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { checkAdminToken, startApi } from "../src/guardian/api.ts";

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
const g = new Guardian(chain, d, admin, new AdminApprovalOracle(DATA, d.market), DATA);
const { apiHost: host, apiPort: port } = GUARDIAN;
startApi(g, { host, port, adminToken: token, publicRpc: PUBLIC_RPC, faucet: new Faucet(chain, d, admin, DATA, g.store) });
g.start();
console.log(`guardian running for "${d.player.name}" on ${RPC}; API http://${host}:${port}; admin token from ${source}`);
