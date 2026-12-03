// A wallet's trading accounts: its core Portfolio and its personal LimitMatcher book. The SDK creates both at
// addresses derived from the wallet (createAccountWithSeed with the wallet as base), so a wallet finds them again on
// any device without an index. Accounts created at random addresses, as the test scripts do, are found by a
// getProgramAccounts scan.
import { Connection, PublicKey, type AccountInfo, type GetProgramAccountsFilter } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as L from "../percolator/index.ts";
import { LM } from "../percolator/index.ts";
import type { ChainConfig } from "./config.ts";

export interface TradingAccountKeys { portfolio: PublicKey | null; book: PublicKey | null }

/** createAccountWithSeed seed (at most 32 bytes): one portfolio and one book per wallet and Dex. */
export const accountSeed = (kind: "portfolio" | "book", dex: PublicKey) =>
  `bm-${kind === "portfolio" ? "pf" : "bk"}-${dex.toBase58().slice(0, 26)}`;

/** Addresses at which the SDK creates the wallet's portfolio and book. */
export async function derivedAccounts(cfg: ChainConfig, owner: PublicKey): Promise<{ portfolio: PublicKey; book: PublicKey }> {
  const [portfolio, book] = await Promise.all([
    PublicKey.createWithSeed(owner, accountSeed("portfolio", cfg.dex), cfg.percolator),
    PublicKey.createWithSeed(owner, accountSeed("book", cfg.dex), cfg.limitMatcher),
  ]);
  return { portfolio, book };
}

/** The wallet's associated token account for the test-USDC mint (it may not exist yet). */
export const usdcAccount = (cfg: ChainConfig, owner: PublicKey) => getAssociatedTokenAddressSync(cfg.mint, owner);

const keyAt = (b: Buffer, offset: number, key: PublicKey) => b.subarray(offset, offset + 32).equals(key.toBuffer());

/** An initialized portfolio of this Dex that belongs to `owner`. */
export const isPortfolioOf = (cfg: ChainConfig, owner: PublicKey, a: AccountInfo<Buffer> | null): boolean =>
  !!a && a.owner.equals(cfg.percolator) && L.accountKind(a.data) === "portfolio"
  && keyAt(a.data, L.PflOff.dex, cfg.dex) && keyAt(a.data, L.PflOff.owner, owner);

/** An initialized LimitMatcher book of this Dex that belongs to `owner`. */
export const isBookOf = (cfg: ChainConfig, owner: PublicKey, a: AccountInfo<Buffer> | null): boolean =>
  !!a && a.owner.equals(cfg.limitMatcher) && LM.isBook(a.data)
  && keyAt(a.data, LM.BOOK_OFF.dex, cfg.dex) && keyAt(a.data, LM.BOOK_OFF.owner, owner);

function magicFilter(magic: number): GetProgramAccountsFilter {
  const m = Buffer.alloc(4);
  m.writeUInt32LE(magic);
  return { memcmp: { offset: 0, bytes: m.toString("base64"), encoding: "base64" } };
}
const keyFilter = (offset: number, key: PublicKey): GetProgramAccountsFilter => ({ memcmp: { offset, bytes: key.toBase58() } });

/** getProgramAccounts filters (core program) for the portfolios of this Dex, optionally of one owner. */
export const portfolioFilters = (cfg: ChainConfig, owner?: PublicKey): GetProgramAccountsFilter[] => [
  { dataSize: L.PORTFOLIO_SIZE }, magicFilter(L.MAGIC.PORTFOLIO), keyFilter(L.PflOff.dex, cfg.dex),
  ...(owner ? [keyFilter(L.PflOff.owner, owner)] : []),
];
/** getProgramAccounts filters (LimitMatcher program) for the books of this Dex, optionally of one owner. */
export const bookFilters = (cfg: ChainConfig, owner?: PublicKey): GetProgramAccountsFilter[] => [
  { dataSize: LM.BOOK_SIZE }, magicFilter(L.MAGIC.MRET), keyFilter(LM.BOOK_OFF.dex, cfg.dex),
  ...(owner ? [keyFilter(LM.BOOK_OFF.owner, owner)] : []),
];

/** Find the wallet's portfolio and book. The derived addresses cost one RPC call. `scan` also searches accounts at
 *  other addresses with two getProgramAccounts calls, which public RPC endpoints may rate-limit. */
export async function findTradingAccounts(conn: Connection, cfg: ChainConfig, owner: PublicKey, opts: { scan?: boolean } = {}): Promise<TradingAccountKeys> {
  const derived = await derivedAccounts(cfg, owner);
  const [pf, bk] = await conn.getMultipleAccountsInfo([derived.portfolio, derived.book], "confirmed");
  const found = { portfolio: isPortfolioOf(cfg, owner, pf) ? derived.portfolio : null, book: isBookOf(cfg, owner, bk) ? derived.book : null };
  if ((found.portfolio && found.book) || !opts.scan) return found;
  return scanTradingAccounts(conn, cfg, owner);
}

/** Prefer a portfolio bound to one of the owner's books: only such a pair can fill resting orders. */
async function scanTradingAccounts(conn: Connection, cfg: ChainConfig, owner: PublicKey): Promise<TradingAccountKeys> {
  const [portfolios, books] = await Promise.all([
    conn.getProgramAccounts(cfg.percolator, { commitment: "confirmed", filters: portfolioFilters(cfg, owner), dataSlice: { offset: L.PflOff.matcherCtx, length: 32 } }),
    conn.getProgramAccounts(cfg.limitMatcher, { commitment: "confirmed", filters: bookFilters(cfg, owner), dataSlice: { offset: 0, length: 0 } }),
  ]);
  const byAddress = (a: { pubkey: PublicKey }, b: { pubkey: PublicKey }) => (a.pubkey.toBase58() < b.pubkey.toBase58() ? -1 : 1);
  const bookKeys = new Set(books.map((b) => b.pubkey.toBase58()));
  const bound = portfolios.filter((p) => bookKeys.has(new PublicKey(p.account.data).toBase58())).sort(byAddress)[0];
  if (bound) return { portfolio: bound.pubkey, book: new PublicKey(bound.account.data) };
  return { portfolio: [...portfolios].sort(byAddress)[0]?.pubkey ?? null, book: [...books].sort(byAddress)[0]?.pubkey ?? null };
}
