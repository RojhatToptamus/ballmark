// The single-guardian lock: a running holder blocks, a former process with the same id does not.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn, execFileSync } from "child_process";
import { acquireLock } from "../../src/guardian/lock.ts";

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lock-")), "guardian.lock");

test("this process cannot take a lock it holds; after release it can", () => {
  const f = file(), release = acquireLock(f);
  assert.throws(() => acquireLock(f), /already running/);
  release();
  acquireLock(f)();
});

test("a lock of a former process with this process's id is taken over (container restart)", () => {
  const f = file();
  fs.writeFileSync(f, JSON.stringify({ pid: process.pid, startedAt: 0 }));
  acquireLock(f)();
});

test("a running process with the recorded start time blocks; the same id with another start time does not", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "ignore" });
  try {
    await new Promise((r) => setTimeout(r, 300));
    const start = Date.parse(execFileSync("ps", ["-o", "lstart=", "-p", String(child.pid)], { encoding: "utf8" }).trim());
    const f = file();
    fs.writeFileSync(f, JSON.stringify({ pid: child.pid, startedAt: start }));
    assert.throws(() => acquireLock(f), /already running/);
    fs.writeFileSync(f, JSON.stringify({ pid: child.pid, startedAt: start - 3_600_000 }));
    acquireLock(f)();
    fs.writeFileSync(f, String(child.pid)); // the older format: an alive id counts as running
    assert.throws(() => acquireLock(f), /already running/);
  } finally { child.kill(); }
});
