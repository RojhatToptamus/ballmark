// Shared helpers for the end-to-end runs.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { E6, ROOT } from "../src/config.ts";

export class Report {
  lines: string[] = []; failed = 0; passed = 0;
  out(s: string) { this.lines.push(s); console.log(s); }
  check(ok: boolean, msg: string) { if (ok) this.passed++; else this.failed++; this.out(`- [${ok ? "x" : " "}] ${ok ? "" : "**MISMATCH** "}${msg}`); }
  finish(file: string): never {
    this.out(`\n**${this.failed === 0 ? `All ${this.passed} checks matched` : `${this.failed} of ${this.passed + this.failed} checks did not match`}**`);
    fs.mkdirSync(path.join(ROOT, "results"), { recursive: true });
    fs.writeFileSync(path.join(ROOT, "results", file), this.lines.join("\n") + "\n");
    process.exit(this.failed ? 1 : 0);
  }
}
/** E6 fixed point → decimal string. */
export const usd = (x: bigint) => { const neg = x < 0n, a = neg ? -x : x; return `${neg ? "-" : ""}${a / E6}.${(a % E6).toString().padStart(6, "0")}`.replace(/\.?0+$/, ""); };
export const Q = (n: number) => BigInt(Math.round(n * 1e6));
export const near = (a: bigint, b: bigint, tol: bigint) => (a > b ? a - b : b - a) <= tol;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const POLL_MS = Number(process.env.E2E_POLL_MS ?? 500);
export async function until(what: string, cond: () => Promise<boolean>, timeoutMs = Number(process.env.E2E_TIMEOUT_MS ?? 300_000)) {
  const t0 = Date.now();
  while (!(await cond())) { if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for: ${what}`); await sleep(POLL_MS); }
}

/** Condition for `until`: the guardian finished a fixing to `fee` (the mark is there, the feed's fixing has ended, an
 *  open market has its cap back). */
export const fixingDone = (g: { state: { fixing?: unknown } }, c: { market(): Promise<{ markPrice: bigint }> }, fee: bigint) => async () => !g.state.fixing && (await c.market()).markPrice === fee;

/** A random operator account for one test run: the tests never use a fixed password. */
export function testOperator() {
  return { username: `test-${crypto.randomBytes(4).toString("hex")}`, password: crypto.randomBytes(24).toString("base64url") };
}
/** JSON requests to the guardian API at `api`. With `operator` true the request carries the test account's session:
 *  it signs in on first use, and again once when the API answers 401 (a guardian restart ends every session). */
export function apiCaller(api: string, account: { username: string; password: string }) {
  let cookie: string | null = null;
  async function signIn() {
    const res = await fetch(`${api}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(account) });
    if (!res.ok) throw new Error(`test operator sign-in failed: HTTP ${res.status}`);
    cookie = res.headers.get("set-cookie")!.split(";")[0];
  }
  return async (method: string, p: string, body?: unknown, operator = false) => {
    const send = async () => {
      if (operator && !cookie) await signIn();
      return fetch(api + p, { method, headers: { "content-type": "application/json", ...(operator ? { cookie: cookie! } : {}) }, body: body ? JSON.stringify(body) : undefined });
    };
    let res = await send();
    if (operator && res.status === 401) { cookie = null; res = await send(); }
    return { status: res.status, body: await res.json() as any };
  };
}
