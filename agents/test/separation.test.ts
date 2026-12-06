// The agents are clients of the protocol: nothing in src/ or web/src/ imports them, and they import from src/ only
// the public SDK and keyless helpers (no config with the admin key path, no Chain, no guardian code).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = /\.(ts|tsx|mts|js|mjs|jsx|vue|svelte)$/;
function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" ? [] : files(p);
    return SOURCE.test(e.name) ? [p] : [];
  });
}
/** Every module specifier: import/export ... from "x", import("x"), require("x"), import "x". */
function specifiers(text: string): string[] {
  const out: string[] = [];
  for (const re of [/\bfrom\s+["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']/g, /\brequire\s*\(\s*["']([^"']+)["']/g, /\bimport\s+["']([^"']+)["']/g])
    for (const m of text.matchAll(re)) out.push(m[1]);
  return out;
}
const inside = (file: string, spec: string, dir: string) => spec.startsWith(".") && path.resolve(path.dirname(file), spec).startsWith(dir + path.sep);

test("nothing in src/ or web/src/ imports from agents/", () => {
  const agents = path.join(ROOT, "agents");
  const scanned = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "web", "src"))];
  assert.ok(scanned.length > 20, "the scan found the sources");
  const bad = scanned.flatMap((f) => specifiers(fs.readFileSync(f, "utf8")).filter((s) => inside(f, s, agents) || /(^|\/)agents\//.test(s) && !s.startsWith(".")).map((s) => `${path.relative(ROOT, f)}: ${s}`));
  assert.deepEqual(bad, []);
});

test("agents/ imports from src/ only the public SDK and keyless helpers", () => {
  const src = path.join(ROOT, "src");
  const allowed = (abs: string) => abs.startsWith(path.join(src, "sdk") + path.sep) || ["files.ts", "redact.ts", path.join("oracle", "programs.ts")].some((f) => abs === path.join(src, f));
  const bad: string[] = [];
  for (const f of files(path.join(ROOT, "agents"))) {
    for (const s of specifiers(fs.readFileSync(f, "utf8"))) {
      if (!s.startsWith(".")) continue;
      const abs = path.resolve(path.dirname(f), s);
      if (abs.startsWith(src + path.sep) && !allowed(abs)) bad.push(`${path.relative(ROOT, f)}: ${s}`);
    }
  }
  assert.deepEqual(bad, []);
});
