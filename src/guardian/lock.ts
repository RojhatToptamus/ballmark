// One guardian per market: a lock file in the data directory holds the process id of the running guardian. It stops
// a second guardian that uses the same data directory. A guardian started elsewhere with a copy of the deployment
// record is not detected.
import fs from "fs";

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

/** Take the lock or throw when a running process holds it. A lock left by a process that no longer runs is taken
 *  over. Returns the release function; the lock is also released when the process exits. */
export function acquireLock(file: string): () => void {
  for (;;) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx" });
      const release = () => {
        process.off("exit", release);
        try { if (fs.readFileSync(file, "utf8") === String(process.pid)) fs.rmSync(file); } catch { /* already gone */ }
      };
      process.on("exit", release);
      return release;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const held = fs.readFileSync(file, "utf8"), pid = Number(held);
      if (pid === process.pid || (pid > 0 && alive(pid))) throw new Error(`a guardian (process ${pid}) is already running for this market (lock ${file})`);
      if (fs.readFileSync(file, "utf8") === held) fs.rmSync(file, { force: true });
    }
  }
}
