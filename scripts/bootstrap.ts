// Deploy the programs and create one closed player market with its on-chain oracle and price feed. Off localnet,
// TRANSFER_FEE_ORACLE must name the EVM contract whose verified fees the market accepts (docs/ORACLE.md).
// Usage: pnpm bootstrap ["Player name"] [placeholder price in USD] [--club "Club"] [--position "Position"] [--fictional]
// The placeholder price only matters until the opening auction replaces it. Club and position are optional facts
// shown in the app; never enter a valuation. --fictional marks a made-up player of a test market.
import { parseArgs } from "util";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap, marketFile } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, RPC, IS_LOCAL } from "../src/config.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { club: { type: "string" }, position: { type: "string" }, fictional: { type: "boolean" } } });
const [name = "Demo Player", price = "1000000"] = positionals;
if (!/^\d+$/.test(price)) throw new Error(`the placeholder price must be a whole number of US dollars, got "${price}"`);
const chain = new Chain(RPC, loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL));
const d = await bootstrap(chain, { player: { name, club: values.club ?? null, position: values.position ?? null, fictional: values.fictional ?? false }, placeholderPrice: BigInt(price) });
console.log(`percolator   ${d.percolator.toBase58()}\nlimitMatcher ${d.limitMatcher.toBase58()}\ndex          ${d.dex.toBase58()}\nmarket       ${d.market.toBase58()} (id ${d.marketId})\ntest USDC    ${d.mint.toBase58()}\noracle       ${d.oracle!.oracleProgram.toBase58()} (the market's oracle authority: ${d.oracle!.oracleAuthority.toBase58()})\nprice feed   ${d.oracle!.feed.toBase58()} (program ${d.oracle!.feedProgram.toBase58()}); accepts verified fees from 0x${d.oracle!.emitterAddress.slice(24)} on Wormhole chain ${d.oracle!.emitterChain}\nwritten to   ${marketFile(d.slug)}`);
