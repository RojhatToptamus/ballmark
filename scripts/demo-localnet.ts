// LOCALNET DEMO TOOL. Not a test, and not for devnet or mainnet: it refuses to run unless the RPC endpoint is a local
// validator. In one step it creates a fresh player market and makes it usable for a demo, with real transactions:
//   1. deploys the programs if needed and creates a closed market (as `pnpm bootstrap`);
//   2. starts the guardian and its HTTP API in this process (as `pnpm guardian`);
//   3. three test wallets receive SOL and test USDC from the admin key and deposit collateral;
//   4. two of them rest a bid and an ask at the same price, which cross in the opening auction;
//   5. the operator opens the market through the API (POST /auth/login with ADMIN_USER and ADMIN_PASSWORD, then
//      POST /admin/open);
//   6. the third wallet rests bids and asks inside the trade band.
// With --uma, transfer fees go the whole way as on devnet: anvil forks Sepolia (Foundry needed), the TransferFeeOracle
// contract is deployed there with a 2-hour challenge period, the guardian relays through it, and a local test guardian
// signs the Wormhole messages. A localhost-only control server on GUARDIAN_PORT + 3 lets the browser tests act on the
// fork: POST /advance {"seconds": n} moves its clock, POST /dispute {"assertionId"} disputes an assertion, POST /vote
// {"truthful": bool} decides the last dispute (UMA's vote is replaced by a mock on the fork).
// The opening price is the price at which the two demo orders cross. It is demo input chosen by whoever runs this
// script, not a valuation. The guardian keeps running afterwards: stop it with Ctrl-C and restart it later with
// `pnpm guardian`. The wallets' keypairs are written to data/demo-wallets/ (never committed).
//
// With --no-open, steps 4 to 6 are left out: the market stays in the pre-opening phase with an empty book, as after
// `pnpm bootstrap` (the browser tests rest auction orders and open it through the operator page).
// The operator account is a localnet test account from ADMIN_USER and ADMIN_PASSWORD (at least 16 characters).
//   ADMIN_USER=... ADMIN_PASSWORD=... pnpm demo:localnet ["Player name"] [--club "Club"] [--position "Position"] [--price <USD>] [--uma] [--no-open]
import { redactUrls } from "../src/redact.ts";
import fs from "fs";
import http from "http";
import path from "path";
import { parseArgs } from "util";
import { Chain, loadAdminKeypair } from "../src/chain.ts";
import { Client, User } from "../src/client.ts";
import { bootstrap } from "../src/deployment.ts";
import { ADMIN_KEYPAIR, CLUSTER, DATA, E6, GUARDIAN, IS_LOCAL, PUBLIC_RPC, RPC } from "../src/config.ts";
import { Guardian } from "../src/guardian/guardian.ts";
import { UmaTransferOracle, type UmaLink } from "../src/guardian/transfer-oracle.ts";
import { EvmOracle } from "../src/oracle/evm.ts";
import { deployTransferFeeOracle, SEPOLIA } from "../src/oracle/evm-deploy.ts";
import { deliverFee } from "../src/oracle/deliver.ts";
import { TestGuardian } from "../src/oracle/test-guardian.ts";
import { ORACLE } from "../src/config.ts";
import { Fork } from "../tests/evm.ts";
import { Faucet } from "../src/guardian/faucet.ts";
import { startApi } from "../src/guardian/api.ts";
import { operatorFromEnv } from "../src/guardian/auth.ts";
import * as sdk from "../src/sdk/index.ts";

// Genesis hashes of the public clusters. A local validator has a random one.
const PUBLIC_GENESIS: Record<string, string> = {
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d": "mainnet-beta",
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG: "devnet",
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY": "testnet",
};
const host = (() => { try { return new URL(RPC).hostname; } catch { return ""; } })();
if (CLUSTER !== "localnet" || !IS_LOCAL || !["127.0.0.1", "localhost", "[::1]"].includes(host))
  throw new Error(`demo:localnet runs on a local validator only; SOLANA_RPC_URL is ${redactUrls(RPC)}`);

const { values, positionals } = parseArgs({ allowPositionals: true, options: { club: { type: "string" }, position: { type: "string" }, price: { type: "string" }, uma: { type: "boolean" }, "no-open": { type: "boolean" } } });
// the demo signs in with this test account to open the market, and the guardian keeps using it
if (!process.env.ADMIN_USER || !process.env.ADMIN_PASSWORD) throw new Error("set ADMIN_USER and ADMIN_PASSWORD (at least 16 characters): the localnet test account the demo signs in with");
const operator = await operatorFromEnv({ ...process.env, ADMIN_PASSWORD_HASH: undefined }, true);
// a made-up player and club for the demo market; the record marks the player as fictional
const [name = "Tomas Quillfeather"] = positionals, priceUsd = values.price ?? "5000000";
if (!/^[1-9]\d*$/.test(priceUsd)) throw new Error(`--price must be a whole number of US dollars, got "${priceUsd}"`);
const price = BigInt(priceUsd); // E6 price units equal whole US dollars (1.000000 = USD 1 million)
const qty = (500n * E6 * E6) / price; // auction size: a notional of 500 test USDC per side
if (qty === 0n) throw new Error("--price is too high for the demo's order size");

const admin = loadAdminKeypair(ADMIN_KEYPAIR, IS_LOCAL), chain = new Chain(RPC, admin);
const genesis = await chain.conn.getGenesisHash();
if (PUBLIC_GENESIS[genesis]) throw new Error(`demo:localnet runs on a local validator only; ${redactUrls(RPC)} serves ${PUBLIC_GENESIS[genesis]}`);
chain.keepLog = false;
const fmt = (v: bigint) => (Number(v) / 1e6).toFixed(2);
console.log(`Ballmark LOCALNET DEMO on ${RPC}. Every step below is a real transaction on the local validator.\n`);

// 1. a fresh, closed market. Per-cluster state files of an older version would be adopted by the new market.
fs.mkdirSync(DATA, { recursive: true });
for (const f of [`guardian-state.${CLUSTER}.json`, `transfer-claims.${CLUSTER}.json`]) fs.rmSync(path.join(DATA, f), { force: true });
// With --uma: a fork of Sepolia with the TransferFeeOracle contract, which the market's feed is bound to.
let fork: Fork | null = null, evm: EvmOracle | null = null, fromBlock: number | null = null;
if (values.uma) {
  fork = await Fork.start();
  const contract = await deployTransferFeeOracle(fork.wallet(0), { ...SEPOLIA, bond: 1_000_000_000n, livenessSeconds: 7_200, consistencyLevel: 200 });
  evm = new EvmOracle(fork.rpc, contract.address, fork.wallet(1).privateKey); // an anvil test key, of value on the fork only
  await fork.mint(evm.wallet.address, 100_000_000_000n);
  fromBlock = contract.block;
  await new TestGuardian().init(chain, ORACLE.wormholeProgram);
  console.log(`TransferFeeOracle ${contract.address} on a local fork of Sepolia (${fork.rpc}), challenge period 7,200 s`);
}
const d = await bootstrap(chain, { player: { name, club: values.club ?? "Saltmarsh Albion FC", position: values.position ?? "Forward", fictional: true }, placeholderPrice: E6, ...(evm ? { transferFeeOracle: evm.address } : {}) });
console.log(`market ${d.market.toBase58()} for "${d.player.name}" created (closed)`);

// 2. guardian and API, as `pnpm guardian` runs them
const link: UmaLink | null = evm && fork ? { evm, vaas: new TestGuardian({ provider: fork.provider, wormhole: SEPOLIA.wormholeCore, fromBlock: fromBlock! }), emitterChain: d.oracle!.emitterChain, deliver: (vaa) => deliverFee(chain, d.oracle!, vaa), pollMs: 2_000, fromBlock, confirmations: fork ? 0 : ORACLE.evmConfirmations } : null;
const g = new Guardian(chain, d, admin, new UmaTransferOracle(DATA, d.market, link), DATA);
const url = `http://${GUARDIAN.apiHost}:${GUARDIAN.apiPort}`;
startApi([g], { host: GUARDIAN.apiHost, port: GUARDIAN.apiPort, operator, publicRpc: PUBLIC_RPC ?? RPC, faucet: new Faucet(chain, d, admin, DATA, g.store) });
g.start();
const api = sdk.createApiClient(url);
for (let n = 0; !(await api.health().then((h) => h.ok, () => false)); n++) {
  if (n === 120) throw new Error(`the guardian at ${url} did not become healthy within 60 s`);
  await new Promise((r) => setTimeout(r, 500));
}

// 3. three funded wallets with collateral
const c = new Client(chain, d), wallets: User[] = [];
const walletDir = path.join(DATA, "demo-wallets");
fs.rmSync(walletDir, { recursive: true, force: true });
fs.mkdirSync(walletDir, { recursive: true, mode: 0o700 });
for (const n of ["alice", "bob", "carol"]) {
  const u = await c.createUser(n, 5_000n * E6);
  await c.deposit(u, 2_000n * E6);
  fs.writeFileSync(path.join(walletDir, `${n}.json`), JSON.stringify([...u.kp.secretKey]), { mode: 0o600 });
  wallets.push(u);
  console.log(`${n} ${u.kp.publicKey.toBase58()}: 5000 test USDC, 2000 deposited`);
}
const [alice, bob, carol] = wallets;

if (!values["no-open"]) {
  // 4. opening auction orders: a bid and an ask at the same price cross
  await c.placeOrder(alice, { index: 0, side: "bid", price, qty });
  await c.placeOrder(bob, { index: 0, side: "ask", price, qty });
  console.log(`alice bids and bob asks ${fmt(qty)} at ${fmt(price)}`);

  // 5. the operator opens the market through the API
  await api.login(process.env.ADMIN_USER!, process.env.ADMIN_PASSWORD!);
  const opened = await api.open();
  console.log(`opened through the API: phase ${opened.phase}, mark ${fmt(BigInt(opened.markPrice))}`);

  // 6. resting orders inside the trade band, 1% and 2% from the mark
  const mk = await c.market(), band = sdk.priceBand(mk.markPrice, mk.maxMoveBps), step = (mk.markPrice * 100n) / 10_000n;
  const ladder = [{ side: "bid", price: mk.markPrice - step }, { side: "bid", price: mk.markPrice - 2n * step }, { side: "ask", price: mk.markPrice + step }, { side: "ask", price: mk.markPrice + 2n * step }] as const;
  for (const [index, o] of ladder.entries()) {
    if (o.price < band.low || o.price > band.high) throw new Error(`demo order at ${fmt(o.price)} is outside the band ${fmt(band.low)} to ${fmt(band.high)}`);
    await c.placeOrder(carol, { index, side: o.side, price: o.price, qty: qty / 5n });
  }
  console.log(`carol rests ${ladder.map((o) => `${o.side} ${fmt(qty / 5n)} at ${fmt(o.price)}`).join(", ")} (band ${fmt(band.low)} to ${fmt(band.high)})`);
} else console.log("--no-open: the market stays in the pre-opening phase");

// The fork's control server, for the browser tests (localhost only).
if (fork && evm) {
  const f = fork, vote = await f.mockVote(), disputer = new EvmOracle(f.rpc, evm.address, f.wallet(3).privateKey);
  await f.mint(disputer.wallet.address, 100_000_000_000n);
  const control = GUARDIAN.apiPort + 3;
  http.createServer((q, res) => {
    let body = "";
    q.on("data", (x) => (body += x)).on("end", async () => {
      try {
        const b = body ? JSON.parse(body) : {};
        if (q.method === "POST" && q.url === "/advance") await f.advance(Number(b.seconds));
        else if (q.method === "POST" && q.url === "/dispute") await disputer.dispute(String(b.assertionId));
        else if (q.method === "POST" && q.url === "/vote") await (await vote.decideLast(Boolean(b.truthful))).wait();
        else { res.writeHead(404).end(); return; }
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      } catch (e) { res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message })); }
    });
  }).listen(control, "127.0.0.1");
  console.log(`fork control (tests only) on http://127.0.0.1:${control}: POST /advance, /dispute, /vote`);
}

console.log(`\nDemo market ready. API ${url} (operator account from ADMIN_USER); wallet keypairs in ${walletDir}.`);
console.log("The guardian keeps running. Stop it with Ctrl-C; restart it later with `pnpm guardian`.");
