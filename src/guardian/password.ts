// The operator's password: the account checks and argon2id hashing. No chain or service configuration is loaded
// here, so that `pnpm admin:hash` runs on any machine.
import { hash, Algorithm } from "@node-rs/argon2";

/** argon2id parameters for new hashes: the second recommended option of RFC 9106 (64 MiB, 3 passes, 4 lanes). */
export const ARGON2_PARAMS = { algorithm: Algorithm.Argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 4 } as const;
/** A stored hash must use at least the OWASP minimum (19 MiB, 2 passes); weaker hashes are refused at start. */
const MIN_MEMORY_KIB = 19_456, MIN_TIME = 2;
export const MIN_PASSWORD_LENGTH = 16;
const RESERVED_USERNAMES = ["admin", "root"];

export interface Operator { username: string; passwordHash: string }

/** The username as given, or an error that says why it is refused. */
export function checkUsername(u: string | undefined): string {
  if (!u) throw new Error("ADMIN_USER is empty");
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(u)) throw new Error("ADMIN_USER must be 3 to 64 characters: letters, digits, dot, underscore or hyphen");
  if (RESERVED_USERNAMES.includes(u.toLowerCase())) throw new Error(`ADMIN_USER must be a custom name, not "${u}"`);
  return u;
}

/** The hash as given if it is an argon2id hash in PHC format with at least the minimum parameters. */
export function checkPasswordHash(h: string | undefined): string {
  if (!h) throw new Error("ADMIN_PASSWORD_HASH is empty; create it with: pnpm admin:hash");
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]{11,}\$[A-Za-z0-9+/]{22,}$/.exec(h.trim());
  if (!m) throw new Error("ADMIN_PASSWORD_HASH is not an argon2id hash ($argon2id$v=19$m=...,t=...,p=...$salt$hash); create it with: pnpm admin:hash");
  if (Number(m[1]) < MIN_MEMORY_KIB || Number(m[2]) < MIN_TIME) throw new Error(`ADMIN_PASSWORD_HASH uses weak parameters (m=${m[1]}, t=${m[2]}); create a new one with: pnpm admin:hash`);
  return h.trim();
}

/** A new argon2id hash of `password`; refuses a password shorter than MIN_PASSWORD_LENGTH characters. */
export async function hashPassword(password: string): Promise<string> {
  if ([...password].length < MIN_PASSWORD_LENGTH) throw new Error(`the password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  return hash(password, ARGON2_PARAMS);
}
