// Persistence of the agents in BALLMARK_DATA/agents/: config.json (the operator's settings), state.json (per agent:
// operator state, memory, last actions and errors) and keys/<id>.json (the activity bots' keypairs, mode 600). Every
// write is atomic (src/files.ts). Also the disclosure file BALLMARK_DATA/agents/operator-accounts.json, mode 644, which
// names the operator's test wallets for the guardian to publish.
import fs from "fs";
import path from "path";
import { Keypair } from "@solana/web3.js";
import { requirePrivateFile, writeFileAtomic } from "../../src/files.ts";
import type { OperatorAccount } from "../../src/sdk/api-types.ts";

/** JSON with bigints, written as "123n" strings. */
export const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x), 2);
export const fromJson = (s: string): unknown => JSON.parse(s, (_k, x) => (typeof x === "string" && /^-?\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x));

export function readJson(file: string): unknown {
  try { return fromJson(fs.readFileSync(file, "utf8")); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
  }
}
export function writeJson(file: string, v: unknown, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, toJson(v) + "\n", { mode });
}

export const agentsDir = (data: string) => path.join(data, "agents");

/** A keypair file; created (mode 600) when it does not exist. An existing file must be private. */
export function loadOrCreateKeypair(file: string, what: string): Keypair {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); // a new folder only; an existing one keeps its mode
    fs.writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  }
  requirePrivateFile(file, what, { fix: false });
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")) as number[]));
}

export interface OperatorAccounts { version: 1; accounts: OperatorAccount[] }
export const disclosure = (accounts: OperatorAccount[]): OperatorAccounts => ({ version: 1, accounts });
/** Written only when its content changes. */
export function writeDisclosure(data: string, accounts: OperatorAccount[]): boolean {
  const file = path.join(agentsDir(data), "operator-accounts.json"), text = JSON.stringify(disclosure(accounts), null, 2) + "\n";
  try { if (fs.readFileSync(file, "utf8") === text) return false; } catch { /* not written yet */ }
  fs.mkdirSync(agentsDir(data), { recursive: true });
  writeFileAtomic(file, text, { mode: 0o644 });
  return true;
}
