// Checks the production build in dist/: the Buffer polyfill (src/polyfills.ts) must run before any code that uses the
// global Buffer. ES modules evaluate their static imports depth-first, in import order, before their own body, so a
// chunk that calls Buffer.from while it loads and is evaluated before the polyfill leaves the page blank ("Buffer is
// not defined"). The dev server and the Playwright tests run unbundled code and cannot see this.
// Usage: pnpm web:build && pnpm web:check-build. Adapted from the check by the oracle-launch session.
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(import.meta.dirname, "..", "dist");
const fail = (msg) => { console.error(`check-build: ${msg}`); process.exit(1); };
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const entries = [...html.matchAll(/<script type="module"[^>]*src="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (entries.length !== 1) fail(`expected one module entry in index.html, found ${entries.length}`);
const read = (rel) => fs.readFileSync(path.join(dist, rel), "utf8");
/** Static imports of a chunk, in source order. */
const imports = (rel) => [...read(rel).matchAll(/import(?:[^"';]*?from)?\s*"(\.\/[^"]+\.js)"/g)].map((m) => path.join(path.dirname(rel), m[1]));
const POLYFILL = /globalThis\.Buffer\s*\?\?=/;
const USES = /(^|[^.\w$])Buffer\.(from|alloc|allocUnsafe|isBuffer|concat|byteLength)\b/;

// Evaluation order: post-order of a depth-first walk over the static imports.
const order = [], seen = new Set();
const visit = (rel) => { if (seen.has(rel)) return; seen.add(rel); for (const i of imports(rel)) visit(i); order.push(rel); };
visit(entries[0]);
const p = order.findIndex((f) => POLYFILL.test(read(f)));
if (p === -1) fail("no chunk that the entry loads sets globalThis.Buffer");
for (const before of order.slice(0, p)) if (USES.test(read(before))) fail(`${before} uses Buffer and is evaluated before the polyfill in ${order[p]}`);
const own = read(order[p]), at = own.search(POLYFILL), early = USES.exec(own.slice(0, at));
if (early) fail(`${order[p]} uses Buffer at offset ${early.index}, before its own polyfill at ${at}`);
console.log(`check-build: ${order[p]} sets Buffer; ${p} chunk(s) evaluated before it do not use Buffer, ${order.length - p - 1} after it may`);
