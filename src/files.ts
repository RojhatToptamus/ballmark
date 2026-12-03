// File writes that never leave a half-written file: the data goes to a temporary file in the same directory, which
// then replaces the target in one rename. A crash leaves either the old or the new content.
import fs from "fs";
import path from "path";

export function writeFileAtomic(file: string, data: string | Uint8Array, opts: { mode?: number } = {}) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, data, { mode: opts.mode });
  if (opts.mode !== undefined) fs.chmodSync(tmp, opts.mode);
  fs.renameSync(tmp, file);
}

/** A file that holds a secret must not be readable by other users. With `fix` it is made private (mode 600) and a
 *  line says so; otherwise the caller gets an error that says how to fix it. */
export function requirePrivateFile(file: string, what: string, opts: { fix: boolean }) {
  const mode = fs.statSync(file).mode & 0o777;
  if ((mode & 0o077) === 0) return;
  if (!opts.fix) throw new Error(`${what} ${file} can be read by other users (mode ${mode.toString(8)}); run: chmod 600 ${file}`);
  fs.chmodSync(file, 0o600);
  console.log(`[files] ${what} ${file} could be read by other users (mode ${mode.toString(8)}); it is now mode 600`);
}
