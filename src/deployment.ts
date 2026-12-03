// One deployment = our two programs + one Dex + one test-USDC mint + one player market.
import fs from "fs";
import path from "path";
import { Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { ACCOUNT_SIZE, MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeAccount3Instruction, createInitializeMint2Instruction } from "@solana/spl-token";
import { Chain } from "./chain.ts";
import * as L from "./percolator/index.ts";
import { CLUSTER, DATA, DEPLOYMENT, ELF_DIR, IS_LOCAL, marketParams, PROGRAMS_FILE, RPC } from "./config.ts";
import type { PlayerInfo } from "./sdk/api-types.ts";
import type { ChainConfig } from "./sdk/config.ts";
import { requirePrivateFile, writeFileAtomic } from "./files.ts";

export interface Deployment {
  rpc: string; createdAt: string;
  /** Facts the operator entered at market creation. Never a valuation. */
  player: PlayerInfo;
  percolator: PublicKey; limitMatcher: PublicKey;
  dex: PublicKey; mint: PublicKey; vault: PublicKey; feeVault: PublicKey; keeperToken: PublicKey;
  market: PublicKey; marketId: bigint;
  /** oracleAuth of the market. Prototype: a hot key held by the guardian service. */
  oracle: Keypair;
  signatures: Record<string, string>;
}
const PK_FIELDS = ["percolator", "limitMatcher", "dex", "mint", "vault", "feeVault", "keeperToken", "market"] as const;

/** The deployment's public addresses in the form the SDK uses. */
export const chainConfigOf = (d: Deployment): ChainConfig => ({
  cluster: CLUSTER, percolator: d.percolator, limitMatcher: d.limitMatcher, dex: d.dex, mint: d.mint,
  mintDecimals: L.COLLATERAL_DECIMALS, vault: d.vault, market: d.market, marketId: d.marketId,
});

export function saveDeployment(d: Deployment, file = DEPLOYMENT) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const o: any = { ...d, marketId: d.marketId.toString(), oracle: [...d.oracle.secretKey] };
  for (const k of PK_FIELDS) o[k] = d[k].toBase58();
  writeFileAtomic(file, JSON.stringify(o, null, 1), { mode: 0o600 }); // it holds the oracle's secret key
}
export function loadDeployment(file = DEPLOYMENT): Deployment {
  if (!fs.existsSync(file)) throw new Error(`no deployment at ${file}; run "pnpm bootstrap" first`);
  requirePrivateFile(file, "deployment record (it holds the oracle's secret key)", { fix: true });
  const o = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const k of PK_FIELDS) o[k] = new PublicKey(o[k]);
  // records written before player metadata existed store only the name
  const player: PlayerInfo = typeof o.player === "string" ? { name: o.player, club: null, position: null, fictional: false } : { ...o.player, fictional: o.player.fictional === true };
  return { ...o, player, marketId: BigInt(o.marketId), oracle: Keypair.fromSecretKey(Uint8Array.from(o.oracle)) };
}

export interface Programs { percolator: PublicKey; limitMatcher: PublicKey; signatures: Record<string, string> }

/** Deploy percolator.so and limit_matcher.so once per cluster. A recorded deployment is reused while both
 *  programs still exist on-chain; set REDEPLOY_PROGRAMS=1 to force new program ids. */
export async function deployPrograms(chain: Chain, say: (s: string) => void = console.log): Promise<Programs> {
  if (fs.existsSync(PROGRAMS_FILE) && !process.env.REDEPLOY_PROGRAMS) {
    const o = JSON.parse(fs.readFileSync(PROGRAMS_FILE, "utf8"));
    const p: Programs = { percolator: new PublicKey(o.percolator), limitMatcher: new PublicKey(o.limitMatcher), signatures: o.signatures };
    const [a, b] = await Promise.all([chain.conn.getAccountInfo(p.percolator), chain.conn.getAccountInfo(p.limitMatcher)]);
    if (a?.executable && b?.executable) { say(`reusing deployed programs from ${PROGRAMS_FILE}`); return p; }
  }
  for (const f of ["percolator.so", "limit_matcher.so"])
    if (!fs.existsSync(path.join(ELF_DIR, f))) throw new Error(`${path.join(ELF_DIR, f)} not found; build the programs first: bash programs/build.sh`);
  const sol = (await chain.conn.getBalance(chain.payer.publicKey)) / LAMPORTS_PER_SOL;
  if (sol < 2) throw new Error(`admin ${chain.payer.publicKey.toBase58()} has ${sol} SOL; about 2 SOL is needed to deploy`);
  say(`deploying percolator.so and limit_matcher.so from ${ELF_DIR}`);
  const core = await chain.deploy(path.join(ELF_DIR, "percolator.so"), path.join(DATA, `deploy-percolator.${CLUSTER}.json`));
  const lm = await chain.deploy(path.join(ELF_DIR, "limit_matcher.so"), path.join(DATA, `deploy-limit-matcher.${CLUSTER}.json`));
  const p: Programs = { percolator: core.programId, limitMatcher: lm.programId, signatures: { deployPercolator: core.sig, deployLimitMatcher: lm.sig } };
  fs.mkdirSync(path.dirname(PROGRAMS_FILE), { recursive: true });
  fs.writeFileSync(PROGRAMS_FILE, JSON.stringify({ percolator: p.percolator.toBase58(), limitMatcher: p.limitMatcher.toBase58(), signatures: p.signatures }, null, 1));
  return p;
}

/** Deploy the programs if needed, then create a fresh Dex, a test-USDC mint and one closed market (maxOi = 1). */
export async function bootstrap(chain: Chain, opts: { player: PlayerInfo; placeholderPrice: bigint; say?: (s: string) => void }): Promise<Deployment> {
  const say = opts.say ?? console.log, admin = chain.payer;
  if (!opts.player.name.trim()) throw new Error("the player name is required");
  if (IS_LOCAL && (await chain.conn.getBalance(admin.publicKey)) < 20 * LAMPORTS_PER_SOL)
    await chain.airdrop(admin.publicKey, BigInt(100 * LAMPORTS_PER_SOL));
  const programs = await deployPrograms(chain, say);
  const signatures: Record<string, string> = { ...programs.signatures };
  const P = programs.percolator;
  const rent = (n: number) => chain.conn.getMinimumBalanceForRentExemption(n, "confirmed");
  const newTokenAccount = async (label: string, space: number, init: (k: PublicKey) => TransactionInstruction) => {
    const kp = Keypair.generate();
    await chain.send(label, [SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: kp.publicKey, lamports: await rent(space), space, programId: TOKEN_PROGRAM_ID }), init(kp.publicKey)], [kp]);
    return kp.publicKey;
  };
  const mint = await newTokenAccount("create test-USDC mint", MINT_SIZE, (k) => createInitializeMint2Instruction(k, L.COLLATERAL_DECIMALS, admin.publicKey, null));
  // the market creator's fee account and the keeper's liquidation-fee account, both held by the admin
  const feeVault = await newTokenAccount("create fee vault", ACCOUNT_SIZE, (k) => createInitializeAccount3Instruction(k, mint, admin.publicKey));
  const keeperToken = await newTokenAccount("create keeper token account", ACCOUNT_SIZE, (k) => createInitializeAccount3Instruction(k, mint, admin.publicKey));
  const dex = await chain.newAccount(P, L.DEX_SIZE, "create Dex account");
  const [vault] = L.deriveDexVault(P, dex);
  signatures.initDex = await chain.send("InitDex", [L.initDex(P, { dex, admin: admin.publicKey, mint, feeVault, decimals: L.COLLATERAL_DECIMALS, createFee: 0n })]);
  const market = await chain.newAccount(P, L.MARKET_SIZE, "create Market account");
  const oracle = Keypair.generate();
  signatures.createMarket = await chain.send("CreateMarket", [L.createMarket(P, { dex, market, mint, oracleAuth: oracle.publicKey, creator: admin.publicKey, creatorToken: feeVault, feeVault, params: marketParams(opts.placeholderPrice) })]);
  const mk = L.parseMarket(await chain.data(market));
  const d: Deployment = { rpc: RPC, createdAt: new Date().toISOString(), player: opts.player, percolator: P, limitMatcher: programs.limitMatcher, dex, mint, vault, feeVault, keeperToken, market, marketId: mk.marketId, oracle, signatures };
  saveDeployment(d);
  return d;
}
