// The operator's disclosed accounts (a test market maker, activity bots): read from
// BALLMARK_DATA/agents/operator-accounts.json, which the operator's agents write in their own folder. The guardian only reads it, to label fills and to split volume between users and
// operator accounts; it does not run or control those accounts. A missing or malformed file means no disclosed accounts.
import fs from "fs";
import path from "path";
import { PublicKey } from "@solana/web3.js";
import type { OperatorAccount } from "../sdk/api-types.ts";

const ROLES = new Set(["market-maker", "activity-bot"]);
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const wallet = (v: unknown) => { if (typeof v !== "string") return false; try { new PublicKey(v); return true; } catch { return false; } };

/** The valid entries of a parsed file; anything else is left out. */
export function parseOperatorAccounts(json: unknown): OperatorAccount[] {
  const list = (json as { accounts?: unknown })?.accounts;
  if (!Array.isArray(list)) return [];
  return list.filter((a): a is OperatorAccount => wallet(a?.wallet) && text(a?.label, 40) && ROLES.has(a?.role) && text(a?.purpose, 300))
    .map(({ wallet, label, role, purpose }) => ({ wallet, label, role, purpose })).slice(0, 20);
}

/** Reads the file again only when it changed. */
export function operatorAccountsReader(dataDir: string): () => OperatorAccount[] {
  const file = path.join(dataDir, "agents", "operator-accounts.json");
  let mtime = -1, value: OperatorAccount[] = [];
  return () => {
    let m = 0;
    try { m = fs.statSync(file).mtimeMs; } catch { return (value = []), (mtime = -1), value; }
    if (m !== mtime) {
      mtime = m;
      try { value = parseOperatorAccounts(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { value = []; }
    }
    return value;
  };
}
