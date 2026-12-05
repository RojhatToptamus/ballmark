// One guardian per market: a lock file in the data directory holds the process id and the start time of the running
// guardian. It stops a second guardian that uses the same data directory. A guardian started elsewhere with a copy of
// the deployment record is not detected. The start time tells a running guardian apart from a later process that got
// the same process id (common after a container restart, where a guardian can even get its own old id).
import fs from "fs";
import { execFileSync } from "child_process";

/** Start of this process, ms since the epoch. */
const STARTED_AT = Math.round(Date.now() - process.uptime() * 1000);
/** Lock files this process holds now, with their release functions. */
const held = new Map<string, () => void>();

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
/** Start of process `pid` (ms, to the second) from `ps`, or null when `ps` cannot tell. */
function startOf(pid: number): number | null {
  try {
    const t = Date.parse(execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
    return Number.isNaN(t) ? null : t;
  } catch { return null; }
}
/** Whether the process that wrote a lock still runs: its id is alive and, when both start times are known, the
 *  process with that id started when the lock's writer did. Without `ps` an alive id counts as running. */
function running(pid: number, startedAt: number | null): boolean {
  if (!(pid > 0) || !alive(pid)) return false;
  if (pid === process.pid) return false; // this process does not hold it (see `held`): a former process with our id
  const start = startedAt === null ? null : startOf(pid);
  return start === null || startedAt === null || Math.abs(start - startedAt) < 2_000;
}
function parseLock(text: string): { pid: number; startedAt: number | null } {
  try { const j = JSON.parse(text); if (typeof j === "number") return { pid: j, startedAt: null }; return { pid: Number(j.pid), startedAt: typeof j.startedAt === "number" ? j.startedAt : null }; }
  catch { return { pid: Number(text), startedAt: null }; }
}

function releaseAll() { for (const release of [...held.values()]) release(); }
/** What SIGINT and SIGTERM do: without a stop handler, release the locks and exit at once. With one (the guardian
 *  service sets it), run it, then release the locks and exit with the code it returns. A second signal during the
 *  stop exits at once, so a stuck stop can always be ended. */
let stopHandler: ((signal: NodeJS.Signals) => Promise<number>) | null = null, stopping = false;
let signalsHooked = false;
function hookSignals() {
  if (signalsHooked) return;
  signalsHooked = true;
  process.on("exit", releaseAll);
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) process.on(sig, () => {
    if (!stopHandler || stopping) { releaseAll(); process.exit(code); }
    stopping = true;
    stopHandler(sig).then((exitCode) => { releaseAll(); process.exit(exitCode); }, (e) => {
      console.error(`[lock] the stop handler failed: ${(e as Error).message}`);
      releaseAll(); process.exit(1);
    });
  });
}
/** Run `handler` on the first SIGINT or SIGTERM instead of exiting at once; the locks are released after it. */
export function setStopHandler(handler: (signal: NodeJS.Signals) => Promise<number>) { stopHandler = handler; hookSignals(); }

/** Take the lock or throw when a running process holds it. A lock left by a process that no longer runs is taken
 *  over. Returns the release function; the lock is also released when the process exits or gets SIGINT or SIGTERM
 *  (after the stop handler, when one is set). */
export function acquireLock(file: string): () => void {
  const mine = JSON.stringify({ pid: process.pid, startedAt: STARTED_AT });
  for (;;) {
    if (held.has(file)) throw new Error(`a guardian (process ${process.pid}) is already running for this market (lock ${file})`);
    try {
      fs.writeFileSync(file, mine, { flag: "wx" });
      const release = () => {
        held.delete(file);
        try { if (fs.readFileSync(file, "utf8") === mine) fs.rmSync(file); } catch { /* already gone */ }
      };
      held.set(file, release);
      hookSignals();
      return release;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const text = fs.readFileSync(file, "utf8"), { pid, startedAt } = parseLock(text);
      if (running(pid, startedAt)) throw new Error(`a guardian (process ${pid}) is already running for this market (lock ${file})`);
      if (fs.readFileSync(file, "utf8") === text) fs.rmSync(file, { force: true });
    }
  }
}
