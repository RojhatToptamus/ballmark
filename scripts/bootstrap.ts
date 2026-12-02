// Deploy the programs and create one closed player market. Usage: pnpm bootstrap ["Player name"] [placeholder price in EUR]
// The placeholder price only matters until the opening auction replaces it.
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, RPC, DEPLOYMENT, IS_LOCAL } from "../src/config.ts";

const chain = new Chain(RPC, loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL));
const d = await bootstrap(chain, { player: process.argv[2] ?? "Demo Player", placeholderPrice: BigInt(process.argv[3] ?? 1_000_000) });
console.log(`percolator   ${d.percolator.toBase58()}\nlimitMatcher ${d.limitMatcher.toBase58()}\ndex          ${d.dex.toBase58()}\nmarket       ${d.market.toBase58()} (id ${d.marketId})\ntest USDC    ${d.mint.toBase58()}\nwritten to   ${DEPLOYMENT}`);
