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
