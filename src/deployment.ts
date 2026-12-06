// One deployment = our four programs + one Dex + one player market with its on-chain oracle. The first deployment also
// creates the test-USDC mint; every further market (bootstrap with `base`) gets its own Dex on the same programs and mint.
import { redactUrls } from "./redact.ts";
import fs from "fs";
import path from "path";
import { Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { ACCOUNT_SIZE, MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeAccount3Instruction, createInitializeMint2Instruction } from "@solana/spl-token";
import { Chain } from "./chain.ts";
import * as L from "./percolator/index.ts";
import { CLUSTER, DATA, DEPLOYMENT, ELF_DIR, IS_LOCAL, LOCAL_TEST_EMITTER, marketParams, ORACLE, PROGRAMS_FILE, RPC } from "./config.ts";
import * as O from "./oracle/programs.ts";
import type { PlayerInfo } from "./sdk/api-types.ts";
import type { ChainConfig } from "./sdk/config.ts";
import { requirePrivateFile, writeFileAtomic } from "./files.ts";

export interface Deployment {
  /** The market's key in app URLs and API routes. A record written before slugs existed uses its market id. */
  slug: string;
  rpc: string; createdAt: string;
  /** Facts the operator entered at market creation. Never a valuation. */
  player: PlayerInfo;
  percolator: PublicKey; limitMatcher: PublicKey;
  dex: PublicKey; mint: PublicKey; vault: PublicKey; feeVault: PublicKey; keeperToken: PublicKey;
  market: PublicKey; marketId: bigint;
  /** The market's oracle: the EwmaOracle program address is its oracle authority; no key can move the mark.
   *  null only for a market of the program tests, whose oracle authority is `testOracleKey`. */
  oracle: OracleSetup | null;
  testOracleKey?: Keypair;
  signatures: Record<string, string>;
}
/** Addresses of the oracle of one market. `emitterAddress`: the EVM contract whose Wormhole messages the feed accepts
 *  (32 bytes, hex), on Wormhole chain `emitterChain`. */
export interface OracleSetup extends O.OracleAccounts { wormhole: PublicKey; emitterChain: number; emitterAddress: string }
const ORACLE_PK_FIELDS = ["oracleProgram", "oracleConfig", "oracleAuthority", "feedProgram", "feed", "percolator", "market", "wormhole"] as const;
const PK_FIELDS = ["percolator", "limitMatcher", "dex", "mint", "vault", "feeVault", "keeperToken", "market"] as const;

/** The deployment's public addresses in the form the SDK uses. */
export const chainConfigOf = (d: Deployment): ChainConfig => ({
  cluster: CLUSTER, percolator: d.percolator, limitMatcher: d.limitMatcher, dex: d.dex, mint: d.mint,
  mintDecimals: L.COLLATERAL_DECIMALS, vault: d.vault, market: d.market, marketId: d.marketId,
});

export function saveDeployment(d: Deployment, file = DEPLOYMENT) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const o: any = { ...d, marketId: d.marketId.toString(), oracle: d.oracle && { ...d.oracle }, testOracleKey: d.testOracleKey && [...d.testOracleKey.secretKey] };
  for (const k of PK_FIELDS) o[k] = d[k].toBase58();
  if (d.oracle) for (const k of ORACLE_PK_FIELDS) o.oracle[k] = d.oracle[k].toBase58();
  writeFileAtomic(file, JSON.stringify(o, null, 1), { mode: 0o600 });
}
export function loadDeployment(file = DEPLOYMENT): Deployment {
  if (!fs.existsSync(file)) throw new Error(`no deployment at ${file}; run "pnpm bootstrap" first`);
  requirePrivateFile(file, "deployment record", { fix: true });
  const o = JSON.parse(fs.readFileSync(file, "utf8"));
  if (Array.isArray(o.oracle)) throw new Error(`${file} describes a market whose oracle is a key held by the guardian. This version runs markets with the on-chain oracle only; create a new market with "pnpm bootstrap"`);
  for (const k of PK_FIELDS) o[k] = new PublicKey(o[k]);
  if (o.oracle) for (const k of ORACLE_PK_FIELDS) o.oracle[k] = new PublicKey(o.oracle[k]);
  // records written before player metadata existed store only the name
  const player: PlayerInfo = typeof o.player === "string" ? { name: o.player, club: null, position: null, fictional: false } : { ...o.player, fictional: o.player.fictional === true };
  return { ...o, slug: o.slug ?? String(o.marketId), player, marketId: BigInt(o.marketId), oracle: o.oracle ?? null, testOracleKey: o.testOracleKey ? Keypair.fromSecretKey(Uint8Array.from(o.testOracleKey)) : undefined };
}

/** Records of the markets created with a base deployment: one file per market, data/markets/<slug>.<cluster>.json. */
export const MARKETS_DIR = path.join(DATA, "markets");
export const marketFile = (slug: string) => path.join(MARKETS_DIR, `${slug}.${CLUSTER}.json`);

/** Every market of this cluster: the first deployment's record, then the others in the order they were created. */
export function loadDeployments(): Deployment[] {
  const suffix = `.${CLUSTER}.json`;
  const others = fs.existsSync(MARKETS_DIR) ? fs.readdirSync(MARKETS_DIR).filter((f) => f.endsWith(suffix)).map((f) => loadDeployment(path.join(MARKETS_DIR, f))) : [];
  const all = [...(fs.existsSync(DEPLOYMENT) ? [loadDeployment()] : []), ...others.sort((a, b) => a.createdAt.localeCompare(b.createdAt))];
  if (!all.length) throw new Error(`no deployment at ${DEPLOYMENT} or in ${MARKETS_DIR}; run "pnpm bootstrap" first`);
  if (new Set(all.map((d) => d.slug)).size !== all.length) throw new Error("two market records have the same slug");
  return all;
}

const ELFS = { percolator: "percolator.so", limitMatcher: "limit_matcher.so", ewmaOracle: "ewma_oracle.so", fixingFeed: "fixing_feed.so" } as const;
type ProgramName = keyof typeof ELFS;
export type Programs = Record<ProgramName, PublicKey> & { signatures: Record<string, string> };

/** Deploy the four programs once per cluster. A recorded program is reused while it still exists on-chain; set
 *  REDEPLOY_PROGRAMS=1 to force new program ids. */
export async function deployPrograms(chain: Chain, say: (s: string) => void = console.log): Promise<Programs> {
  const names = Object.keys(ELFS) as ProgramName[];
  const old = fs.existsSync(PROGRAMS_FILE) && !process.env.REDEPLOY_PROGRAMS ? JSON.parse(fs.readFileSync(PROGRAMS_FILE, "utf8")) : {};
  const p = { signatures: { ...(old.signatures ?? {}) } } as Programs;
  const missing: ProgramName[] = [];
  for (const n of names) {
    const id = old[n] ? new PublicKey(old[n]) : null;
    if (id && (await chain.conn.getAccountInfo(id))?.executable) p[n] = id; else missing.push(n);
  }
  if (!missing.length) { say(`reusing deployed programs from ${PROGRAMS_FILE}`); return p; }
  for (const n of missing)
    if (!fs.existsSync(path.join(ELF_DIR, ELFS[n]))) throw new Error(`${path.join(ELF_DIR, ELFS[n])} not found; build the programs first: bash programs/build.sh`);
  const sol = (await chain.conn.getBalance(chain.payer.publicKey)) / LAMPORTS_PER_SOL;
  if (sol < 2) throw new Error(`admin ${chain.payer.publicKey.toBase58()} has ${sol} SOL; about 2 SOL is needed to deploy`);
  for (const n of missing) {
    say(`deploying ${ELFS[n]} from ${ELF_DIR}`);
    const r = await chain.deploy(path.join(ELF_DIR, ELFS[n]), path.join(DATA, `deploy-${ELFS[n].replace(".so", "")}.${CLUSTER}.json`));
    p[n] = r.programId; p.signatures[`deploy:${n}`] = r.sig;
  }
  fs.mkdirSync(path.dirname(PROGRAMS_FILE), { recursive: true });
  fs.writeFileSync(PROGRAMS_FILE, JSON.stringify({ ...Object.fromEntries(names.map((n) => [n, p[n].toBase58()])), signatures: p.signatures }, null, 1));
  return p;
}

/** Deploy the programs if needed, then create a fresh Dex, a test-USDC mint (unless `base` gives one) and one closed market (maxOi = 1) whose
 *  oracle authority is the EwmaOracle program address, fed by a new fixing feed. The feed accepts verified transfer
 *  fees from one EVM contract (TRANSFER_FEE_ORACLE; on localnet the test emitter if unset) and opening prices from
 *  the admin. `transferFeeOracle`: the contract's address, instead of the configured one. `keyOracle`: program tests only, a market whose oracle authority is a key the test holds. */
export async function bootstrap(chain: Chain, opts: { player: PlayerInfo; placeholderPrice: bigint; say?: (s: string) => void; keyOracle?: boolean; transferFeeOracle?: string;
  /** A new Dex on this deployment's programs, test-USDC mint, fee vault and keeper account, saved as `slug`. */
  base?: Deployment; slug?: string }): Promise<Deployment> {
  const say = opts.say ?? console.log, admin = chain.payer;
  if (!opts.player.name.trim()) throw new Error("the player name is required");
  if (IS_LOCAL && (await chain.conn.getBalance(admin.publicKey)) < 20 * LAMPORTS_PER_SOL)
    await chain.airdrop(admin.publicKey, BigInt(100 * LAMPORTS_PER_SOL));
  const base = opts.base;
  if (base && !base.oracle) throw new Error("a new market needs a base deployment with the on-chain oracle");
  const programs: Programs = base ? { percolator: base.percolator, limitMatcher: base.limitMatcher, ewmaOracle: base.oracle!.oracleProgram, fixingFeed: base.oracle!.feedProgram, signatures: {} }
    : await deployPrograms(chain, say);
  const signatures: Record<string, string> = { ...programs.signatures };
  const P = programs.percolator;
  const rent = (n: number) => chain.conn.getMinimumBalanceForRentExemption(n, "confirmed");
  const newTokenAccount = async (label: string, space: number, init: (k: PublicKey) => TransactionInstruction) => {
    const kp = Keypair.generate();
    await chain.send(label, [SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: kp.publicKey, lamports: await rent(space), space, programId: TOKEN_PROGRAM_ID }), init(kp.publicKey)], [kp]);
    return kp.publicKey;
  };
  const mint = base?.mint ?? await newTokenAccount("create test-USDC mint", MINT_SIZE, (k) => createInitializeMint2Instruction(k, L.COLLATERAL_DECIMALS, admin.publicKey, null));
  // the market creator's fee account and the keeper's liquidation-fee account, both held by the admin
  const feeVault = base?.feeVault ?? await newTokenAccount("create fee vault", ACCOUNT_SIZE, (k) => createInitializeAccount3Instruction(k, mint, admin.publicKey));
  const keeperToken = base?.keeperToken ?? await newTokenAccount("create keeper token account", ACCOUNT_SIZE, (k) => createInitializeAccount3Instruction(k, mint, admin.publicKey));
  const dex = await chain.newAccount(P, L.DEX_SIZE, "create Dex account");
  const [vault] = L.deriveDexVault(P, dex);
  signatures.initDex = await chain.send("InitDex", [L.initDex(P, { dex, admin: admin.publicKey, mint, feeVault, decimals: L.COLLATERAL_DECIMALS, createFee: 0n })]);
  const market = await chain.newAccount(P, L.MARKET_SIZE, "create Market account");
  const params = marketParams(opts.placeholderPrice);
  const create = (oracleAuth: PublicKey) => chain.send("CreateMarket", [L.createMarket(P, { dex, market, mint, oracleAuth, creator: admin.publicKey, creatorToken: feeVault, feeVault, params })]);
  let oracle: OracleSetup | null = null, testOracleKey: Keypair | undefined;
  if (opts.keyOracle) {
    if (!IS_LOCAL) throw new Error("a market with a key as oracle authority is for the program tests on a local validator only");
    testOracleKey = Keypair.generate();
    signatures.createMarket = await create(testOracleKey.publicKey);
  } else {
    const emitter = opts.transferFeeOracle ?? ORACLE.transferFeeOracle ?? (IS_LOCAL ? LOCAL_TEST_EMITTER : null);
    if (!emitter) throw new Error("set TRANSFER_FEE_ORACLE to the address of the TransferFeeOracle contract (docs/ORACLE.md): the market's feed accepts verified fees from this contract only, and it cannot be changed later");
    const emitterAddress = emitter.slice(2).toLowerCase().padStart(64, "0");
    const config = Keypair.generate(), feed = Keypair.generate(), [oracleAuthority, bump] = O.deriveOracleAuthority(programs.ewmaOracle, config.publicKey);
    oracle = { oracleProgram: programs.ewmaOracle, oracleConfig: config.publicKey, oracleAuthority, feedProgram: programs.fixingFeed, feed: feed.publicKey, percolator: P, market,
      wormhole: ORACLE.wormholeProgram, emitterChain: ORACLE.emitterChain, emitterAddress };
    signatures.createMarket = await create(oracleAuthority);
    const account = async (kp: Keypair, space: number, owner: PublicKey) => SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: kp.publicKey, lamports: await rent(space), space, programId: owner });
    signatures.initFeed = await chain.send("FixingFeed: Init", [await account(feed, O.FEED_SIZE, programs.fixingFeed),
      O.initFeed({ feedProgram: programs.fixingFeed, feed: feed.publicKey, wormhole: ORACLE.wormholeProgram, market, admin: admin.publicKey, emitterChain: ORACLE.emitterChain, emitterAddress: Buffer.from(emitterAddress, "hex") })], [feed]);
    // horizon = the market's premium decay: the mark follows the trade premium at the product's speed (patch 0002)
    signatures.initOracle = await chain.send("EwmaOracle: Init", [await account(config, O.EWMA_CONFIG_SIZE, programs.ewmaOracle),
      O.initEwmaOracle({ ...oracle, bump, maxFeedAgeSlots: ORACLE.maxFeedAgeSlots, horizonSlots: (params.fundingCfg! >> 48n) & 0xffffn })], [config]);
  }
  const mk = L.parseMarket(await chain.data(market));
  const d: Deployment = { slug: opts.slug ?? String(mk.marketId), rpc: redactUrls(RPC) /* the cluster, not its key: records get copied */, createdAt: new Date().toISOString(), player: opts.player, percolator: P, limitMatcher: programs.limitMatcher, dex, mint, vault, feeVault, keeperToken, market, marketId: mk.marketId, oracle, testOracleKey, signatures };
  saveDeployment(d, opts.slug ? marketFile(opts.slug) : DEPLOYMENT);
  return d;
}
