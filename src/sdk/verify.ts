// A one-time check of the deployment data that a browser loads from GET /config: the accounts it names must exist on
// chain as described, so that a wrong or tampered configuration cannot point the app at other accounts. Run it once
// after loading the configuration and refuse to trade when it reports a problem.
import type { Connection } from "@solana/web3.js";
import * as L from "../percolator/index.ts";
import type { ChainConfig } from "./config.ts";

export interface ConfigCheck { ok: boolean; problems: string[] }

/** One RPC call. Checks: both programs exist and are executable; the Dex and the market belong to the core program;
 *  the market belongs to this Dex and has this market id; the Dex's mint, decimals and vault are the configured ones,
 *  and the vault is the Dex's vault address (PDA). */
export async function verifyChainConfig(conn: Connection, cfg: ChainConfig): Promise<ConfigCheck> {
  const problems: string[] = [];
  const [core, matcher, dexInfo, marketInfo] = await conn.getMultipleAccountsInfo([cfg.percolator, cfg.limitMatcher, cfg.dex, cfg.market], "confirmed");
  if (!core?.executable) problems.push("the core program does not exist or is not executable");
  if (!matcher?.executable) problems.push("the LimitMatcher program does not exist or is not executable");
  const owned = (info: typeof dexInfo, what: string) => {
    if (!info) { problems.push(`the ${what} account does not exist`); return false; }
    if (!info.owner.equals(cfg.percolator)) { problems.push(`the ${what} account does not belong to the core program`); return false; }
    return true;
  };
  const parse = <T>(f: () => T, what: string): T | null => { try { return f(); } catch { problems.push(`the ${what} account is not a valid ${what}`); return null; } };
  if (owned(dexInfo, "Dex")) {
    const dex = parse(() => L.parseDex(dexInfo!.data), "Dex");
    if (dex) {
      if (!dex.quoteMint.equals(cfg.mint)) problems.push("the Dex's collateral mint is not the configured mint");
      if (dex.decimals !== cfg.mintDecimals) problems.push("the Dex's decimals are not the configured decimals");
      if (!dex.vault.equals(cfg.vault)) problems.push("the Dex's vault is not the configured vault");
    }
  }
  if (!L.deriveDexVault(cfg.percolator, cfg.dex)[0].equals(cfg.vault)) problems.push("the configured vault is not the Dex's vault address");
  if (owned(marketInfo, "market")) {
    const mk = parse(() => L.parseMarket(marketInfo!.data), "market");
    if (mk && !mk.dex.equals(cfg.dex)) problems.push("the market does not belong to the configured Dex");
    if (mk && mk.marketId !== cfg.marketId) problems.push("the market id is not the configured one");
  }
  return { ok: problems.length === 0, problems };
}
