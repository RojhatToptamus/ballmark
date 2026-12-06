// Operator sign-in for the guardian API: one account from the server's environment (ADMIN_USER and
// ADMIN_PASSWORD_HASH, an argon2id hash), a session cookie, sessions in memory, a per-address limit on failed
// attempts, and an audit record of every sign-in and every operator action. This authenticates the operator to the
// guardian only; the guardian still holds the hot keys, and nothing here is an on-chain control.
import crypto from "crypto";
import http from "http";
import { hash, verify } from "@node-rs/argon2";
import { addressKey } from "./faucet.ts";
import { RequestError } from "./request-error.ts";
import { ARGON2_PARAMS, checkPasswordHash, checkUsername, hashPassword, type Operator } from "./password.ts";

export { ARGON2_PARAMS, checkPasswordHash, checkUsername, hashPassword, MIN_PASSWORD_LENGTH, type Operator } from "./password.ts";
export const SESSION_TTL_MS = 3_600_000;
export const MAX_FAILURES = 5;
export const LOCKOUT_MS = 15 * 60_000;

/** The operator account from the environment. Off localnet ADMIN_USER and ADMIN_PASSWORD_HASH are required and a
 *  plain ADMIN_PASSWORD is refused. On localnet a test account may give ADMIN_PASSWORD instead of the hash, and
 *  without ADMIN_USER there is no account: every operator action is refused. */
export async function operatorFromEnv(env: NodeJS.ProcessEnv, local: boolean): Promise<Operator | null> {
  if (env.ADMIN_TOKEN !== undefined) console.warn("[auth] ADMIN_TOKEN is no longer used; the operator signs in with ADMIN_USER and a password");
  if (!local && env.ADMIN_PASSWORD !== undefined) throw new Error("ADMIN_PASSWORD is for localnet test accounts only; off localnet set ADMIN_PASSWORD_HASH (pnpm admin:hash) and remove ADMIN_PASSWORD");
  if (!local || env.ADMIN_USER || env.ADMIN_PASSWORD_HASH) {
    const username = checkUsername(env.ADMIN_USER);
    if (local && !env.ADMIN_PASSWORD_HASH && env.ADMIN_PASSWORD) return { username, passwordHash: await hashPassword(env.ADMIN_PASSWORD) };
    return { username, passwordHash: checkPasswordHash(env.ADMIN_PASSWORD_HASH) };
  }
  if (env.ADMIN_PASSWORD) throw new Error("ADMIN_PASSWORD is set without ADMIN_USER");
  return null;
}

export type AuditKind = "login" | "logout" | "action";
export interface AuditEntry { at: string; kind: AuditKind; username: string; client: string; ok: boolean; detail: string }

/** Constant-time equality of two strings of any length. */
function sameText(a: string, b: string): boolean {
  const h = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export interface AuthOptions {
  /** Whether the cookie gets the Secure flag; false only on localnet over plain HTTP. */
  secure: boolean;
  /** Records an audit entry (the guardian log and the store). */
  audit: (e: AuditEntry) => void;
  now?: () => number;
}

export type LoginResult = { ok: true; cookie: string; username: string; expiresAt: number } | { ok: false; retryAfterSeconds?: number };

/** Sessions and the failure limit, in memory: a restart signs the operator out and clears the limit. */
export class Auth {
  private sessions = new Map<string, { username: string; expiresAt: number }>();
  private failures = new Map<string, { count: number; first: number; lockedUntil: number }>();
  /** argon2 runs one verification at a time, so that parallel attempts queue instead of adding up memory. */
  private queue: Promise<unknown> = Promise.resolve();
  private now: () => number;
  /** The cookie name: the __Host- prefix makes browsers refuse it without Secure, Path=/ and a Domain attribute. */
  readonly cookieName: string;

  constructor(private operator: Operator | null, private o: AuthOptions) {
    this.now = o.now ?? Date.now;
    this.cookieName = o.secure ? "__Host-ballmark_session" : "ballmark_session";
  }

  /** Seconds the client must wait before its next attempt, 0 when it may try now. */
  waitSeconds(client: string): number {
    const f = this.failures.get(addressKey(client)), now = this.now();
    if (!f) return 0;
    if (f.lockedUntil > now) return Math.ceil((f.lockedUntil - now) / 1000);
    if (f.lockedUntil || now - f.first >= LOCKOUT_MS) this.failures.delete(addressKey(client));
    return 0;
  }

  private fail(client: string) {
    const key = addressKey(client), now = this.now(), f = this.failures.get(key);
    const cur = f && now - f.first < LOCKOUT_MS ? f : { count: 0, first: now, lockedUntil: 0 };
    cur.count++;
    if (cur.count >= MAX_FAILURES) cur.lockedUntil = now + LOCKOUT_MS;
    this.failures.set(key, cur);
  }

  private verify(passwordHash: string, password: string): Promise<boolean> {
    const run = this.queue.then(() => verify(passwordHash, password).catch(() => false));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Checks the credentials. The argon2 verification always runs, also for a wrong username or without an account,
   *  and the answer never says which part was wrong. */
  async login(username: unknown, password: unknown, client: string): Promise<LoginResult> {
    const wait = this.waitSeconds(client);
    const name = typeof username === "string" ? username.slice(0, 200) : "";
    if (wait > 0) {
      const known = this.operator !== null && sameText(name, this.operator.username);
      this.o.audit({ at: new Date(this.now()).toISOString(), kind: "login", username: known ? name : "(unknown)", client, ok: false, detail: "rate limited" });
      return { ok: false, retryAfterSeconds: wait };
    }
    const pw = typeof password === "string" && password.length <= 1024 ? password : "";
    // without an account the verification runs against a fixed hash of a random password, so the timing is the same
    const passwordHash = this.operator?.passwordHash ?? DUMMY_HASH;
    const userOk = this.operator !== null && sameText(name, this.operator.username);
    const passwordOk = await this.verify(passwordHash, pw);
    const ok = userOk && passwordOk && pw.length > 0;
    // a name other than the account's is not logged: it can be a password typed into the wrong field
    this.o.audit({ at: new Date(this.now()).toISOString(), kind: "login", username: userOk ? name : "(unknown)", client, ok, detail: ok ? "signed in" : "wrong username or password" });
    if (!ok) { this.fail(client); return { ok: false }; }
    this.failures.delete(addressKey(client));
    this.sweep();
    const id = crypto.randomBytes(32).toString("base64url"), expiresAt = this.now() + SESSION_TTL_MS;
    this.sessions.set(id, { username: this.operator!.username, expiresAt });
    return { ok: true, cookie: this.cookie(id, SESSION_TTL_MS / 1000), username: this.operator!.username, expiresAt };
  }

  private cookie(value: string, maxAge: number): string {
    return `${this.cookieName}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${this.o.secure ? "; Secure" : ""}`;
  }

  private sweep() {
    const now = this.now();
    for (const [id, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(id);
  }

  /** The signed-in operator of this request, or null. */
  session(req: http.IncomingMessage): { username: string; expiresAt: number } | null {
    const id = cookieValue(req.headers.cookie, this.cookieName);
    if (!id) return null;
    const s = this.sessions.get(id);
    if (!s) return null;
    if (s.expiresAt <= this.now()) { this.sessions.delete(id); return null; }
    return s;
  }

  /** Ends the request's session; returns the cookie header that clears it. */
  logout(req: http.IncomingMessage): string {
    const id = cookieValue(req.headers.cookie, this.cookieName);
    if (id) this.sessions.delete(id);
    return this.cookie("", 0);
  }

  /** The signed-in operator's name, or a 401. */
  require(req: http.IncomingMessage): string {
    const s = this.session(req);
    if (!s) throw new RequestError("sign-in required", 401);
    return s.username;
  }
}

/** argon2id hash of a random password, made once at load with the same parameters as real hashes. */
const DUMMY_HASH = await hash(crypto.randomBytes(32).toString("hex"), ARGON2_PARAMS);

/** Refuses a browser request from another site: the Origin header, when present, must name the host the request
 *  was sent to (behind a trusted proxy, the forwarded host), and Sec-Fetch-Site must not be cross-site. Requests
 *  without these headers do not come from a web page (curl, scripts) and cannot carry the operator's cookie from one. */
export function requireSameOrigin(req: http.IncomingMessage, trustProxy: boolean) {
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string" && site !== "same-origin" && site !== "none") throw new RequestError("cross-origin request refused", 403);
  const origin = req.headers.origin;
  if (origin === undefined) return;
  const fwdHost = trustProxy ? req.headers["x-forwarded-host"] : undefined, fwdProto = trustProxy ? req.headers["x-forwarded-proto"] : undefined;
  const host = (typeof fwdHost === "string" ? fwdHost.split(",")[0].trim() : req.headers.host) ?? "";
  const proto = typeof fwdProto === "string" ? fwdProto.split(",")[0].trim() : "http";
  let o: URL;
  try { o = new URL(origin); } catch { throw new RequestError("cross-origin request refused", 403); }
  if (o.host !== host || o.protocol !== `${proto}:`) throw new RequestError("cross-origin request refused", 403);
}
