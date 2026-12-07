// Create the markets listed in deploy/markets.json that have no record yet, each with its own Dex on the programs and
// the test-USDC mint of the existing markets (on an empty cluster, of the first market it creates), and its feed bound to the file's TransferFeeOracle. Only markets of
// fictional players. A record is written after the market's last transaction, so a run that fails creates the market
// again next time. Usage: pnpm markets:create [file]   (production: the ballmark-markets unit, before the guardian)
import fs from "fs";
import path from "path";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { bootstrap, loadDeployments, marketFile } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, IS_LOCAL, ROOT, RPC } from "../src/config.ts";

interface Entry { slug: string; name: string; club?: string; position?: string; listingPrice: string; fictional: boolean }
const file = process.argv[2] ?? path.join(ROOT, "deploy", "markets.json");
const list = JSON.parse(fs.readFileSync(file, "utf8")) as { transferFeeOracle: string | null; markets: Entry[] };
const oracle = list.transferFeeOracle ?? undefined;
if (oracle !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(oracle)) throw new Error(`${file}: transferFeeOracle must be an EVM address`);
const todo = list.markets.filter((m) => !fs.existsSync(marketFile(m.slug)));
if (!todo.length) { console.log("every market in the list exists"); process.exit(0); }
// Off localnet a feed must name the USD contract: without it nothing is created (a feed's contract cannot change later)
if (!oracle && !IS_LOCAL) { console.log(`${file} names no transferFeeOracle yet: no market created`); process.exit(0); }
const existing = loadDeployments();
let base = existing[0];
const chain = new Chain(RPC, loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL));
for (const m of todo) {
  if (!/^[a-z0-9-]{1,40}$/.test(m.slug) || existing.some((d) => d.slug === m.slug)) throw new Error(`slug "${m.slug}": lower-case letters, digits and hyphens, not used by another market`);
  if (m.fictional !== true) throw new Error(`${m.slug}: only markets of fictional players are created from this list`);
  if (!/^[1-9]\d*$/.test(m.listingPrice)) throw new Error(`${m.slug}: listingPrice must be a whole number of US dollars`);
  const d = await bootstrap(chain, { base, slug: m.slug, transferFeeOracle: oracle, placeholderPrice: BigInt(m.listingPrice),
    player: { name: m.name, club: m.club ?? null, position: m.position ?? null, fictional: true } });
  base ??= d;
  console.log(`created ${m.slug}: market ${d.market.toBase58()}, Dex ${d.dex.toBase58()}, listing price ${m.listingPrice}`);
}
