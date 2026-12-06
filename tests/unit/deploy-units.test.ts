// The systemd units a release ships (deploy/services.json): checks that need no systemd. systemd builds a unit's mount
// namespace for every one of its steps, root ("+") steps included, so a sandboxed unit cannot prepare its own folders:
// whatever it binds must exist before it starts, made by a unit it requires and that the deploy starts first.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const DEPLOY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "deploy");
type Unit = Map<string, string[]>; // key → values in order, from the [Unit] and [Service] sections
function readUnit(name: string): Unit {
  const u: Unit = new Map();
  for (const raw of fs.readFileSync(path.join(DEPLOY, `${name}.service`), "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("[")) continue;
    const i = line.indexOf("=");
    u.set(line.slice(0, i), [...(u.get(line.slice(0, i)) ?? []), line.slice(i + 1)]);
  }
  return u;
}
const words = (u: Unit, key: string) => (u.get(key) ?? []).flatMap((v) => v.split(/\s+/)).filter(Boolean);
const services: string[] = JSON.parse(fs.readFileSync(path.join(DEPLOY, "services.json"), "utf8")).services.map((s: { unit: string }) => s.unit);

test("every listed service ships its unit file", () => {
  for (const s of services) assert.ok(fs.existsSync(path.join(DEPLOY, `${s}.service`)), `${s}.service`);
});

test("a sandboxed unit has no root steps", () => {
  for (const s of services) {
    const u = readUnit(s), sandboxed = ["TemporaryFileSystem", "BindPaths", "BindReadOnlyPaths", "ReadWritePaths", "InaccessiblePaths"].some((k) => u.has(k));
    if (!sandboxed) continue;
    for (const k of ["ExecStartPre", "ExecStart", "ExecStartPost"]) for (const v of u.get(k) ?? []) assert.ok(!v.startsWith("+"), `${s}: ${k}=${v}`);
  }
});

test("what a sandboxed unit binds or reads from /run is made by a unit it requires, listed and started before it", () => {
  for (const [at, s] of services.entries()) {
    const u = readUnit(s), required = words(u, "Requires"), after = words(u, "After");
    const makers = required.map((r) => r.replace(/\.service$/, ""));
    for (const m of makers) {
      assert.ok(after.includes(`${m}.service`), `${s} starts after ${m}`);
      assert.ok(services.indexOf(m) >= 0 && services.indexOf(m) < at, `${m} is listed before ${s} in services.json`);
    }
    const made = makers.map((m) => readUnit(m));
    const createdDirs = made.flatMap((m) => (m.get("ExecStart") ?? []).filter((v) => /\binstall -d\b/.test(v)).map((v) => v.split(/\s+/).at(-1)!));
    // a bind source without "-" must exist when the unit starts
    for (const p of [...words(u, "BindPaths"), ...words(u, "ReadWritePaths")].filter((p) => !p.startsWith("-") && p.startsWith("/opt/ballmark/data/")))
      assert.ok(createdDirs.includes(p), `${s}: ${p} is created by a required unit`);
    for (const f of (u.get("EnvironmentFile") ?? []).map((v) => v.replace(/^-/, "")).filter((f) => f.startsWith("/run/"))) {
      const dir = f.split("/")[2];
      assert.ok(made.some((m) => (m.get("RuntimeDirectory") ?? []).includes(dir) && (m.get("RemainAfterExit") ?? []).includes("yes")),
        `${s}: ${f} lives in the runtime folder of a required unit that stays active`);
    }
  }
});

test("a hidden path inside a temporary file system is optional (\"-\"), or the namespace fails", () => {
  for (const s of services) {
    const u = readUnit(s), tmp = words(u, "TemporaryFileSystem").map((t) => t.replace(/:.*$/, ""));
    for (const p of words(u, "InaccessiblePaths")) if (tmp.some((t) => p.startsWith(`${t}/`))) assert.ok(false, `${s}: ${p} lies inside ${tmp.join(", ")}; prefix it with -`);
  }
});

test("the RPC line is written root-only from the start", () => {
  const s = readUnit("ballmark-agents-setup");
  assert.deepEqual(s.get("RuntimeDirectoryMode"), ["0700"]);
  const copy = (s.get("ExecStart") ?? []).find((v) => v.includes("rpc.env"))!;
  assert.match(copy, /^\/bin\/sh -c 'umask 077; /, "the file is created mode 600, never readable by others for a moment");
});

test("the agents never load guardian.env and cannot read it", () => {
  const u = readUnit("ballmark-agents");
  assert.ok(!(u.get("EnvironmentFile") ?? []).some((f) => f.includes("guardian.env")));
  assert.ok(words(u, "InaccessiblePaths").includes("/opt/ballmark/guardian.env"));
  assert.ok(words(u, "InaccessiblePaths").includes("/opt/ballmark/keys"));
});
