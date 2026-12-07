#!/usr/bin/env node
// ballmark-deploy: installs, switches on, checks, confirms and rolls back Ballmark releases on the one server.
// Installed by hand as /usr/local/lib/ballmark/ballmark-deploy.mjs (root:root 0644) with the wrapper
// /usr/local/sbin/ballmark-deploy. A deployment never replaces this file. Plain Node (no dependencies), so that it
// does not depend on any release's node_modules.
//
// Layout under BASE (/opt/ballmark):
//   releases/<id>/         one release: the commit's files, node_modules, web/dist   (id = UTC time-12 hex of the sha)
//   current -> releases/<id>          the guardian and the market maker run here (systemd WorkingDirectory)
//   web/current -> releases/<id>/web/dist   Caddy serves this
//   data/ keys/ *.env      persistent state and secrets: a deployment never writes them, except a restore below
//   backups/<time>-<id>/   copy of data/ taken while the guardian is stopped, before each switch
//   deploy/state.json      what is current, previous, pending, on trial, failed; deploy/status.json (public)
//
// Commands (through sudo; the wrapper runs the changing ones as a transient systemd unit, so a lost SSH connection
// does not stop them half-way):
//   stage <file> <sha256> [--force]   check, unpack and install a release next to the running one; it becomes pending
//   activate [--wait-minutes N] [--force]   switch the pending release on when the market is quiet and the running
//                                     one is healthy; check it; on any failure switch back. Ends in "trial".
//   confirm <id>                      the release on trial passed the external checks: it becomes the confirmed one
//   rollback [--reason text]          switch back from the release on trial, or to the previous confirmed release
//   ack                               clear the alert of a failed deployment (shown in /deploy-status.json)
//   auto                              timer: finish an unconfirmed trial after its deadline (checks, then confirm or
//                                     roll back), recover an interrupted switch, apply a deferred pending release
//   check [--remote <url>] [--expect-sha <sha>]   run the checks and print them as JSON
//   status                            print the state as JSON
//
// Exit codes: 0 done, 1 failed before any switch (nothing changed), 2 rollback failed (needs a person),
// 20 the new release failed and the previous one runs again, 75 another deployment step holds the lock,
// 76 deferred (market busy or the running release unhealthy): the pending release is applied later by `auto`.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const EXIT = { OK: 0, FAIL: 1, ROLLBACK_FAILED: 2, ROLLED_BACK: 20, BUSY: 75, DEFERRED: 76 };
export const ID_RE = /^\d{14}-[0-9a-f]{12}$/;
export const RELEASE_FILE_RE = /^ballmark-(\d{14}-[0-9a-f]{12})\.tgz$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const SHA1_RE = /^[0-9a-f]{40}$/;

export class Failure extends Error { constructor(message, code = EXIT.FAIL) { super(message); this.code = code; } }

export const DEFAULTS = {
  base: "/opt/ballmark",
  appUser: "ballmark",
  api: "http://127.0.0.1:8787",
  /** The public site (https://<domain>) and its domain: set in /etc/ballmark/deploy.json. */
  site: null,
  domain: null,
  guardianService: "ballmark-guardian",
  /** The market maker of releases without deploy/services.json (their background services are the guardian and this). */
  mmService: "ballmark-mm",
  /** Public key of the market maker's wallet: its orders in GET /book show that it quotes. */
  mmOwner: null,
  /** Program ids the deployment must serve (GET /config). */
  expectPrograms: null,
  keepReleases: 5,
  keepBackups: 10,
  healthWaitSeconds: 120,
  mmWaitSeconds: 120,
  trialMinutes: 20,
  maxOracleAgeSlots: 600,
  maxIndexerLagSlots: 900,
  minFreeMegabytes: 1500,
  /** Phases in which nothing is switched: a transfer fixing (the walk), a deficit reset, a wind-down. */
  busyPhases: ["FIXING_CARRYING", "DEFICIT", "WIND_DOWN"],
  systemdDir: "/etc/systemd/system",
  caddyfile: "/etc/caddy/Caddyfile",
  /** The guardian's environment file (as in its systemd unit), for the configuration check of a staged release. */
  guardianEnv: "/opt/ballmark/guardian.env",
};

export function loadConfig(file = process.env.BALLMARK_DEPLOY_CONFIG ?? "/etc/ballmark/deploy.json") {
  const own = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const cfg = { ...DEFAULTS, ...own };
  if (!/^https:\/\/[a-z0-9.-]+$/.test(cfg.site ?? "") || cfg.site !== `https://${cfg.domain}`) throw new Failure(`${file} must set "site" (https://<domain>) and "domain"`);
  return cfg;
}

/** Log to stdout (the deploy workflow reads it through SSH) and to deploy/deploy.log, which stays when the SSH
 *  connection is gone. A closed stdout must not stop a deployment: write errors on it are ignored. */
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
let logFile = null;
export const log = (...a) => {
  const line = [new Date().toISOString(), ...a].join(" ");
  try { console.log(line); } catch { /* the reader is gone */ }
  if (logFile) try { fs.appendFileSync(logFile, line + "\n"); } catch { /* best effort */ }
};

// ---------------------------------------------------------------------------------------------------------- processes
/** Runs a command and returns its result; never throws. */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  return { code: r.status ?? -1, out: r.stdout ?? "", err: (r.stderr ?? "") + (r.error ? String(r.error.message) : "") };
}
/** Runs a command and throws a Failure with its output when it does not exit 0. */
export function must(cmd, args, opts = {}) {
  const r = run(cmd, args, opts);
  if (r.code !== 0) throw new Failure(`${cmd} ${args.join(" ")} exited ${r.code}: ${(r.err || r.out).trim().slice(-800)}`);
  return r.out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One HTTP request through curl, so that a public URL can be resolved to this host (Caddy, TLS, routing). */
export function http(url, { resolve = null, timeout = 10 } = {}) {
  const args = ["-sS", "--compressed", "--max-time", String(timeout), "-H", "cache-control: no-cache", "-o", "-", "-w", "\n%{http_code}\n%{content_type}"];
  if (resolve) args.push("--resolve", resolve);
  args.push(url);
  const r = run("curl", args);
  if (r.code !== 0) return { status: 0, type: "", body: "", error: r.err.trim().split("\n").pop() };
  const lines = r.out.split("\n"), type = lines.pop(), status = Number(lines.pop());
  return { status, type, body: lines.join("\n") };
}
export function json(res) { try { return JSON.parse(res.body); } catch { return null; } }

// ---------------------------------------------------------------------------------------------------------- systemd
const systemctl = (...a) => run("systemctl", a);
export function serviceProp(name, prop) { return systemctl("show", "-p", prop, "--value", name).out.trim(); }
const enabled = (name) => systemctl("is-enabled", "--quiet", name).code === 0;
const active = (name) => systemctl("is-active", "--quiet", name).code === 0;

// ---------------------------------------------------------------------------------------------------------- state
export function paths(cfg) {
  const b = cfg.base;
  return { releases: path.join(b, "releases"), current: path.join(b, "current"), web: path.join(b, "web", "current"), data: path.join(b, "data"),
    backups: path.join(b, "backups"), deploy: path.join(b, "deploy"), state: path.join(b, "deploy", "state.json"), status: path.join(b, "deploy", "public", "status.json"),
    lock: path.join(b, "deploy", "lock") };
}
const linkTarget = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
export const releaseDir = (cfg, id) => path.join(paths(cfg).releases, id);
export function currentId(cfg) { const t = linkTarget(paths(cfg).current); return t ? path.basename(t) : null; }

export function readState(cfg) {
  const p = paths(cfg);
  try { return JSON.parse(fs.readFileSync(p.state, "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  return { confirmed: currentId(cfg), previous: null, pending: null, trial: null, failed: [], history: [], alert: null };
}
export function writeState(cfg, s) {
  const p = paths(cfg);
  fs.mkdirSync(path.dirname(p.status), { recursive: true });
  s.history = (s.history ?? []).slice(-50);
  writeAtomic(p.state, JSON.stringify(s, null, 1) + "\n", 0o600);
  // Public, for monitoring (Caddy serves it as /deploy-status.json): no secret in it.
  const pub = { current: currentId(cfg), confirmed: s.confirmed, pending: s.pending, trial: s.trial ? { id: s.trial.id, phase: s.trial.phase, deadline: s.trial.deadline } : null,
    alert: s.alert, last: s.history.at(-1) ?? null, updatedAt: new Date().toISOString() };
  writeAtomic(p.status, JSON.stringify(pub) + "\n", 0o644);
}
function writeAtomic(file, text, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}
function record(s, event, detail = {}) { s.history.push({ at: new Date().toISOString(), event, ...detail }); log(`${event}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`); }

/** One deployment step at a time. A lock left by a process that no longer runs is taken over. */
export async function withLock(cfg, fn) {
  const dir = paths(cfg).lock;
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try { fs.mkdirSync(dir); }
  catch (e) {
    if (e.code !== "EEXIST") throw e;
    let pid = 0;
    try { pid = Number(fs.readFileSync(path.join(dir, "pid"), "utf8")); } catch { /* being written, or empty */ }
    const alive = pid > 0 && (() => { try { process.kill(pid, 0); return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("ballmark-deploy"); } catch { return false; } })();
    if (alive || pid === 0 && Date.now() - fs.statSync(dir).mtimeMs < 10_000) throw new Failure(`another deployment step holds the lock${pid ? ` (process ${pid})` : ""}`, EXIT.BUSY);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
  }
  fs.writeFileSync(path.join(dir, "pid"), String(process.pid));
  try { return await fn(); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------------------------------------------------- checks
/** Waits until the guardian process runs in `dir`, answers /health with ok, and has ticked since `since` (ms). */
/** A service that systemd restarted at least `limit` times since `startRestarts` keeps exiting: waiting longer for
 *  it only keeps the API down. */
export const crashLooping = (startRestarts, nowRestarts, limit = 2) => nowRestarts - startRestarts >= limit;

export async function guardianReady(cfg, dir, since, seconds = cfg.healthWaitSeconds) {
  const want = linkTarget(dir), until = Date.now() + seconds * 1000;
  const restarts = () => Number(serviceProp(cfg.guardianService, "NRestarts")) || 0, startRestarts = restarts();
  let last = "no answer yet";
  while (Date.now() < until) {
    await sleep(2_000);
    if (crashLooping(startRestarts, restarts()))
      return { ok: false, detail: `the guardian keeps exiting (status ${serviceProp(cfg.guardianService, "ExecMainStatus")}, ${restarts() - startRestarts} restarts by systemd)` };
    const pid = Number(serviceProp(cfg.guardianService, "MainPID"));
    if (!pid) { last = "the guardian service has no main process"; continue; }
    if (linkTarget(`/proc/${pid}/cwd`) !== want) { last = `the guardian runs in ${linkTarget(`/proc/${pid}/cwd`)}, not in ${want}`; continue; }
    const h = json(http(`${cfg.api}/health`, { timeout: 5 }));
    if (!h) { last = "GET /health does not answer"; continue; }
    const tick = h.guardian?.lastTickAt ? Date.parse(h.guardian.lastTickAt) : 0;
    if (h.ok === true && tick >= since) return { ok: true, detail: `ready after ${Math.round((Date.now() - since) / 1000)} s` };
    last = `GET /health ok=${h.ok}, last tick ${h.guardian?.lastTickAt ?? "none"}${h.guardian?.lastError ? `, last error: ${h.guardian.lastError}` : ""}`;
  }
  return { ok: false, detail: last };
}

/** Orders of the market maker's wallet in the book, by side. */
export function mmOrders(book, owner) {
  const mine = (book?.orders ?? []).filter((o) => o.owner === owner);
  return { bids: mine.filter((o) => o.side === "bid").length, asks: mine.filter((o) => o.side === "ask").length };
}
/** Whether the market maker is expected to quote now: the market is open, no transfer is on its way, the oracle is fresh. */
export const mmShouldQuote = (state, cfg) => state?.phase === "OPEN" && state.activeClaimId === null && state.oracleAgeSlots < cfg.maxOracleAgeSlots;

// ---------------------------------------------------------------------------------------------------------- services
const unitExists = (cfg, unit) => fs.existsSync(path.join(cfg.systemdDir, `${unit}.service`)) || run("systemctl", ["cat", `${unit}.service`]).code === 0;

/**
 * The services a release runs besides the guardian, from its deploy/services.json:
 * `{"services":[{"unit":"ballmark-guardian"},{"unit":"ballmark-agents","health":"http://127.0.0.1:8789/health"}]}`.
 * A release without the file runs the market maker (ballmark-mm) when its unit file is installed; its quotes are read
 * from the book. `health`: a loopback URL that answers { ok, problems[], marketMaker: { quoting, expected } }.
 */
export function releaseServices(cfg, dir) {
  const file = path.join(dir ?? "/nonexistent", "deploy", "services.json");
  if (!dir || !fs.existsSync(file)) return cfg.mmService && fs.existsSync(path.join(cfg.systemdDir, `${cfg.mmService}.service`)) ? [{ unit: cfg.mmService, health: null, book: true }] : [];
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(j?.services)) throw new Failure(`${file}: "services" must be a list`);
  return parseServices(j.services, file).filter((x) => x.unit !== cfg.guardianService);
}
export function parseServices(list, where = "services.json") {
  return list.map((x) => {
    if (!/^[a-z][a-z0-9-]*$/.test(x?.unit ?? "")) throw new Failure(`${where}: bad unit name ${JSON.stringify(x?.unit)}`);
    if (x.health !== undefined && x.health !== null && !/^http:\/\/127\.0\.0\.1:\d{2,5}\/[\w/-]*$/.test(x.health)) throw new Failure(`${where}: health of ${x.unit} must be a loopback http URL`);
    return { unit: x.unit, health: x.health ?? null };
  });
}

/** Whether the market maker quotes now, and whether it is expected to: from a service's health (marketMaker), or from
 *  the book for a release without one. null when nothing reports it. */
export function makerState(cfg, services) {
  for (const x of services.filter((y) => y.health)) {
    const j = json(http(x.health, { timeout: 3 }));
    if (j?.marketMaker) return { quoting: !!j.marketMaker.quoting, expected: !!j.marketMaker.expected };
  }
  if (services.some((x) => x.book) && cfg.mmOwner) {
    const st = json(http(`${cfg.api}/state`)), q = mmOrders(json(http(`${cfg.api}/book`)), cfg.mmOwner);
    return { quoting: q.bids + q.asks > 0, expected: mmShouldQuote(st, cfg) };
  }
  return null;
}

/**
 * Moves the background services from one release's list to another's: stops and disables the services that `to` no
 * longer runs, then enables and restarts each service of `to`. With `check`, waits until each stays up for 15 s,
 * answers its health URL with ok, and, when the market maker quoted before (`mmBaseline`), quotes again.
 */
async function applyServices(cfg, from, to, { label, check = true, mmBaseline = null } = {}) {
  const keep = new Set(to.map((x) => x.unit));
  for (const x of from) if (!keep.has(x.unit) && unitExists(cfg, x.unit)) { run("systemctl", ["disable", "--now", x.unit]); log(`stopped and disabled ${x.unit}`); }
  for (const x of to) { must("systemctl", ["enable", "--quiet", x.unit]); must("systemctl", ["restart", x.unit]); }
  if (!check || !to.length) return;
  await sleep(2_000);
  const started = Object.fromEntries(to.map((x) => [x.unit, serviceProp(x.unit, "ExecMainStartTimestampMonotonic")]));
  await sleep(15_000);
  for (const x of to)
    if (!active(x.unit) || serviceProp(x.unit, "ExecMainStartTimestampMonotonic") !== started[x.unit])
      throw new Failure(`${x.unit} of ${label} does not stay up: ${serviceProp(x.unit, "ActiveState")}, restarted by systemd`);
  const until = Date.now() + cfg.mmWaitSeconds * 1000;
  for (const x of to.filter((y) => y.health)) {
    for (;;) {
      const j = json(http(x.health, { timeout: 3 }));
      if (j?.ok === true) break;
      if (Date.now() > until) throw new Failure(`${x.unit} of ${label} is not healthy: ${j ? (j.problems ?? []).join("; ") || "ok=false" : "no answer"}`);
      await sleep(5_000);
    }
  }
  if (mmBaseline) {
    for (;;) {
      const m = makerState(cfg, to);
      if (!m || m.quoting || !m.expected) break;
      if (Date.now() > until) throw new Failure(`the market maker of ${label} placed no orders within ${cfg.mmWaitSeconds} s, although it quoted before`);
      await sleep(5_000);
    }
  }
}

/** What an answer that is not the expected shape says: no answer, an error text, or its type. Never throws. */
export function describeAnswer(j) {
  if (j === null || j === undefined) return "no answer";
  if (typeof j === "object" && typeof j.error === "string") return `error: ${j.error.slice(0, 200)}`;
  return `unexpected answer (${Array.isArray(j) ? "list" : typeof j})`;
}

/**
 * The checks of a running deployment. `remote`: a public URL to check from outside (the deploy workflow); otherwise
 * the local API and the public site resolved to this host. Each result: { name, ok, critical, detail }.
 * `expect`: { sha, release } that the site must serve. `mmBaseline`: whether the market maker quoted before a switch.
 * Every check runs on its own: an exception inside one is that check's failure ("check failed: …"), never a crash of
 * the whole run, so a failed release is reported with the check and the reason.
 */
export function runChecks(cfg, { remote = null, expect = {}, mmBaseline = null } = {}) {
  const out = [], add = (name, ok, detail, critical = true) => out.push({ name, ok: !!ok, critical, detail: String(detail) });
  /** Runs one check: `fn` returns [ok, detail]; an exception fails the check with its message. */
  const check = (name, fn, critical = true) => {
    try { const [ok, detail] = fn(); add(name, ok, detail, critical); }
    catch (e) { add(name, false, `check failed: ${(e?.message ?? String(e)).slice(0, 200)}`, critical); }
  };
  /** Runs `fn` and returns its value, or null when it throws (the checks that use the value then fail on it). */
  const safe = (fn) => { try { return fn(); } catch { return null; } };
  const site = remote ?? cfg.site, resolve = remote ? null : `${cfg.domain}:443:127.0.0.1`;
  const api = remote ? `${remote.replace(/\/$/, "")}/api` : cfg.api;
  const get = (url) => http(url, { resolve: url.startsWith(site) ? resolve : null });

  // the guardian
  const health = safe(() => json(get(`${api}/health`)));
  check("guardian health", () => [health?.ok === true, health && typeof health.ok === "boolean"
    ? `ok=${health.ok}, last tick ${health.guardian?.lastTickAt}, indexer lag ${health.indexer?.lagSlots} slots${health.guardian?.lastError ? `, last error: ${health.guardian.lastError}` : ""}`
    : describeAnswer(health)]);
  if (health && typeof health.ok === "boolean")
    check("indexer lag", () => [(health.indexer?.lagSlots ?? Infinity) <= cfg.maxIndexerLagSlots, `${health.indexer?.lagSlots} slots (limit ${cfg.maxIndexerLagSlots})`]);
  const state = safe(() => json(get(`${api}/state`)));
  const stateOk = typeof state?.phase === "string" && /^\d+$/.test(state?.markPrice ?? "");
  check("market state", () => [stateOk, stateOk ? `phase ${state.phase}, mark ${state.markPrice}, deficit ${state.deficitMode}` : describeAnswer(state)]);
  if (stateOk) check("oracle freshness", () => [state.oracleAgeSlots < cfg.maxOracleAgeSlots, `last oracle update ${state.oracleAgeSlots} slots ago (limit ${cfg.maxOracleAgeSlots})`]);
  const config = safe(() => json(get(`${api}/config`)));
  check("configuration", () => {
    const programsOk = config?.programs && (!cfg.expectPrograms || (config.programs.percolator === cfg.expectPrograms.percolator && config.programs.limitMatcher === cfg.expectPrograms.limitMatcher));
    const ok = !!programsOk && typeof config?.market?.address === "string";
    return [ok, config?.programs ? `market ${config.market?.address}, programs ${config.programs.percolator} / ${config.programs.limitMatcher}` : describeAnswer(config)];
  });
  const book = safe(() => json(get(`${api}/book`)));
  check("order book", () => [Array.isArray(book?.orders), Array.isArray(book?.orders) ? `${book.orders.length} orders, mark ${book.markPrice}` : describeAnswer(book)]);
  const markets = safe(() => json(get(`${api}/markets`)));
  check("markets list", () => [Array.isArray(markets) && markets.length > 0 && (!config?.market || markets.some((m) => m?.address === config.market.address)),
    Array.isArray(markets) ? `${markets.length} market(s)` : describeAnswer(markets)]);
  const marks = safe(() => json(get(`${api}/history/mark?limit=5`)));
  check("mark history", () => [Array.isArray(marks?.points), Array.isArray(marks?.points) ? `${marks.points.length} recent points` : describeAnswer(marks)]);

  // the background services of the current release (not checked from outside: they run here)
  if (!remote) {
    let services = [];
    check("service list", () => { services = releaseServices(cfg, linkTarget(paths(cfg).current)); return [true, services.map((x) => x.unit).join(", ") || "none"]; });
    for (const x of services) {
      check(`service ${x.unit}`, () => unitExists(cfg, x.unit)
        ? [active(x.unit), `${serviceProp(x.unit, "ActiveState")}, ${serviceProp(x.unit, "NRestarts")} automatic restarts`]
        : [false, "unit not installed"]);
      if (x.health) {
        check(`${x.unit} health`, () => {
          const j = json(http(x.health, { timeout: 3 }));
          const problems = Array.isArray(j?.problems) ? j.problems.map(String) : [];
          return [j?.ok === true, j && typeof j.ok === "boolean" ? `ok=${j.ok}${problems.length ? `, problems: ${problems.join("; ")}` : ""}` : describeAnswer(j)];
        });
      }
    }
    // Critical only when it quoted before the switch: it also stops by design (loss limit, position limit, a transfer, a pause).
    let m = null;
    try { m = makerState(cfg, services); } catch (e) { add("market maker quotes", false, `check failed: ${(e?.message ?? String(e)).slice(0, 200)}`, mmBaseline === true); }
    if (m) add("market maker quotes", !m.expected || m.quoting || mmBaseline === false, `quoting: ${m.quoting}; expected to quote: ${m.expected}; quoted before: ${mmBaseline}`, mmBaseline === true);
  }

  // the web app through Caddy (from here: the public name resolved to this host)
  let scripts = [];
  check("web app", () => {
    const index = get(`${site}/`), body = index.body ?? "";
    scripts = [...body.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((x) => x[1]);
    return [index.status === 200 && /text\/html/.test(index.type ?? "") && /<div id="root">/.test(body) && scripts.length > 0, `HTTP ${index.status}${index.error ? ` ${index.error}` : ""}, ${scripts.length} assets referenced`];
  });
  check("web assets", () => {
    const missing = scripts.filter((a) => get(`${site}${a}`).status !== 200);
    return [scripts.length > 0 && missing.length === 0, missing.length ? `missing: ${missing.join(", ")}` : `${scripts.length} assets load`];
  });
  check("web route", () => {
    const slug = config?.market?.slug ?? config?.market?.id;
    if (slug === undefined || slug === null) return [false, `no market in the configuration (${describeAnswer(config)})`];
    const route = get(`${site}/markets/${slug}`);
    return [route.status === 200 && /<div id="root">/.test(route.body ?? ""), `GET /markets/${slug}: HTTP ${route.status}`];
  });
  check("served release", () => {
    const release = json(get(`${site}/release.json`));
    const ok = !!release && typeof release.release === "string" && (!expect.sha || release.sha === expect.sha) && (!expect.release || release.release === expect.release);
    return [ok, release?.release ? `release ${release.release} (${release.sha})${expect.release ? `, expected ${expect.release}` : ""}` : `no release.json (${describeAnswer(release)})`];
  });
  check("public API", () => {
    const publicHealth = json(get(`${site}/api/health`));
    return [publicHealth?.ok === true, publicHealth && typeof publicHealth.ok === "boolean" ? `ok=${publicHealth.ok}` : `GET /api/health through Caddy: ${describeAnswer(publicHealth)}`];
  });
  return out;
}
export const failedCritical = (checks) => checks.filter((c) => c.critical && !c.ok);
const summary = (checks) => checks.map((c) => `${c.ok ? "ok  " : c.critical ? "FAIL" : "warn"} ${c.name}: ${c.detail}`).join("\n");

// ---------------------------------------------------------------------------------------------------------- stage
export function releaseIdOf(fileName) { const m = RELEASE_FILE_RE.exec(fileName); return m ? m[1] : null; }

async function stage(cfg, args) {
  const [file, sum] = args.positional;
  const id = releaseIdOf(path.basename(file ?? ""));
  if (!id) throw new Failure(`bad release file name ${file}: expected ballmark-<14 digits>-<12 hex>.tgz`);
  if (!SHA256_RE.test(sum ?? "")) throw new Failure("bad checksum: expected 64 hexadecimal digits");
  const home = callerHome(), src = path.join(home, path.basename(file));
  const st = fs.lstatSync(src, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new Failure(`no release file ${src}`);
  const actual = crypto.createHash("sha256").update(fs.readFileSync(src)).digest("hex");
  if (actual !== sum) throw new Failure(`checksum mismatch for ${src}`);
  const p = paths(cfg), dir = releaseDir(cfg, id), tmp = `${dir}.staging`;
  return withLock(cfg, async () => {
    const s = readState(cfg);
    if (s.failed?.includes(id) && !args.force) throw new Failure(`release ${id} failed before; stage it with --force to try again`);
    const cur = currentId(cfg);
    if (cur && ID_RE.test(cur) && id < cur && !args.force) throw new Failure(`release ${id} is older than the current ${cur}; use --force to install an older release`);
    if (fs.existsSync(dir)) {
      log(`release ${id} is already installed`);
    } else {
      const free = Number(must("df", ["-Pm", cfg.base]).trim().split("\n").pop().split(/\s+/)[3]);
      if (free < cfg.minFreeMegabytes) throw new Failure(`only ${free} MB free under ${cfg.base}; need ${cfg.minFreeMegabytes} MB`);
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.mkdirSync(tmp, { recursive: true });
      must("tar", ["-xzf", src, "-C", tmp, "--strip-components=1", "--no-same-owner"]);
      const rel = JSON.parse(fs.readFileSync(path.join(tmp, "web", "dist", "release.json"), "utf8"));
      if (rel.release !== id || !SHA1_RE.test(rel.sha ?? "") || !rel.sha.startsWith(id.slice(15))) throw new Failure(`web/dist/release.json names ${rel.release} (${rel.sha}), not ${id}`);
      for (const f of ["package.json", "pnpm-lock.yaml", "scripts/guardian.ts", "web/dist/index.html"])
        if (!fs.existsSync(path.join(tmp, f))) throw new Failure(`the release has no ${f}`);
      releaseServices(cfg, tmp); // refuses a malformed deploy/services.json before anything else
      must("chown", ["-R", `${cfg.appUser}:${cfg.appUser}`, tmp]);
      log(`installing dependencies of ${id}`);
      must("runuser", ["-u", cfg.appUser, "--", "env", `HOME=${cfg.base}`, "pnpm", "install", "--frozen-lockfile", "--prefer-offline", "--reporter=silent"], { cwd: tmp });
      checkGuardianConfig(cfg, tmp, id);
      fs.renameSync(tmp, dir);
    }
    fs.rmSync(src, { force: true });
    s.pending = id; s.stagedAt = new Date().toISOString(); delete s.deferredAt;
    s.failed = (s.failed ?? []).filter((f) => f !== id);
    record(s, "staged", { id });
    writeState(cfg, s);
    prune(cfg, s);
    return EXIT.OK;
  });
}
/**
 * Runs the release's configuration check (GUARDIAN_CHECK_CONFIG=1) with the server's guardian environment, as the
 * service user, parsed by systemd exactly as for the service. A release whose guardian would not start on this
 * server (a missing or invalid setting) is refused before any switch. Releases without the check mode are staged as
 * before; the readiness check after the switch still catches them.
 */
export function checkGuardianConfig(cfg, dir, id) {
  const entry = path.join(dir, "scripts", "guardian.ts");
  if (!fs.existsSync(entry) || !fs.readFileSync(entry, "utf8").includes("GUARDIAN_CHECK_CONFIG")) {
    log(`release ${id} has no configuration check mode; skipped`);
    return;
  }
  // the same files in the same order as the guardian's unit: the release's non-secret settings, then the server's
  const r = run("systemd-run", ["--wait", "--pipe", "--quiet", "--collect", `--uid=${cfg.appUser}`, "-p", `EnvironmentFile=-${path.join(dir, "deploy", "production.env")}`, "-p", `EnvironmentFile=${cfg.guardianEnv}`,
    "-p", `WorkingDirectory=${dir}`, "-p", "RuntimeMaxSec=90", "-E", "GUARDIAN_CHECK_CONFIG=1", "/usr/bin/node", "--import", "tsx", "scripts/guardian.ts"], { stdio: ["ignore", "pipe", "pipe"] });
  const lines = r.out.trim();
  if (lines) log(`configuration check of ${id}:\n${lines}`);
  if (r.code !== 0) throw new Failure(`release ${id} refused: its guardian's configuration check failed on this server (exit ${r.code}); see the lines above`);
}
function callerHome() {
  const user = process.env.CALLER || process.env.SUDO_USER;
  if (!user || !/^[a-z_][a-z0-9_-]*$/.test(user)) throw new Failure("unknown caller: run through sudo");
  const line = must("getent", ["passwd", user]).trim();
  return line.split(":")[5];
}

// ---------------------------------------------------------------------------------------------------------- switch
/** Files outside the release that a release brings: the systemd units and the Caddyfile. Returns the copies to restore. */
function installHostFiles(cfg, dir) {
  const saved = [], changed = [];
  for (const u of [`${cfg.guardianService}.service`, ...releaseServices(cfg, dir).map((x) => `${x.unit}.service`)]) {
    const from = path.join(dir, "deploy", u), to = path.join(cfg.systemdDir, u);
    if (!fs.existsSync(from)) continue;
    const old = fs.existsSync(to) ? fs.readFileSync(to) : null, neu = fs.readFileSync(from);
    if (old && old.equals(neu)) continue;
    saved.push({ file: to, content: old });
    changed.push(u);
  }
  const caddyFrom = path.join(dir, "deploy", "Caddyfile");
  let caddyChanged = false;
  if (fs.existsSync(caddyFrom) && fs.existsSync(cfg.caddyfile) && !fs.readFileSync(caddyFrom).equals(fs.readFileSync(cfg.caddyfile))) {
    must("caddy", ["validate", "--config", caddyFrom, "--adapter", "caddyfile"], { env: { ...process.env, BALLMARK_DOMAIN: cfg.domain } });
    saved.push({ file: cfg.caddyfile, content: fs.readFileSync(cfg.caddyfile) });
    caddyChanged = true;
  }
  for (const u of changed) fs.copyFileSync(path.join(dir, "deploy", u), path.join(cfg.systemdDir, u));
  if (changed.length) must("systemctl", ["daemon-reload"]);
  if (caddyChanged) { fs.copyFileSync(caddyFrom, cfg.caddyfile); must("systemctl", ["reload", "caddy"]); }
  if (changed.length || caddyChanged) log(`host files updated: ${[...changed, ...(caddyChanged ? ["Caddyfile"] : [])].join(", ")}`);
  return saved;
}
function restoreHostFiles(saved) {
  if (!saved?.length) return;
  for (const f of saved) { if (f.content === null) fs.rmSync(f.file, { force: true }); else fs.writeFileSync(f.file, Buffer.from(f.content.data ?? f.content)); }
  run("systemctl", ["daemon-reload"]);
  if (saved.some((f) => f.file.endsWith("Caddyfile"))) run("systemctl", ["reload", "caddy"]);
}

function pointAt(link, target) {
  const tmp = `${link}.tmp`;
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.rmSync(tmp, { force: true });
  fs.symlinkSync(target, tmp);
  fs.renameSync(tmp, link); // rename(2): atomic, every reader sees the old or the new target
}
/** Keeps the previous release's hashed assets, so that a page loaded before the switch still finds its chunks. */
function carryAssets(fromDist, toDist) {
  const from = path.join(fromDist ?? "", "assets"), to = path.join(toDist, "assets");
  if (!fromDist || !fs.existsSync(from) || from === to) return;
  for (const f of fs.readdirSync(from)) { const t = path.join(to, f); if (!fs.existsSync(t)) fs.copyFileSync(path.join(from, f), t); }
}
function backupData(cfg, tag) {
  const p = paths(cfg), dest = path.join(p.backups, `${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${tag}`);
  fs.mkdirSync(p.backups, { recursive: true, mode: 0o700 });
  must("cp", ["-a", p.data, dest]);
  return dest;
}

/**
 * Switches `to` on: stop the guardian (graceful), back up data/, point current at `to`, start the guardian and wait
 * until it is ready, point the web at `to`, restart the market maker and wait for it. Throws a Failure on the first
 * problem; the caller decides what to switch back to. Records progress in state.trial before each step, so that an
 * interrupted switch is finished by `auto`.
 */
async function switchTo(cfg, s, to, { mmBaseline }) {
  const p = paths(cfg), dir = releaseDir(cfg, to), leaving = releaseServices(cfg, linkTarget(p.current));
  const step = (phase) => { s.trial.phase = phase; writeState(cfg, s); log(`switch to ${to}: ${phase}`); };
  step("host-files");
  s.trial.hostFiles = installHostFiles(cfg, dir);
  step("stopping-guardian");
  must("systemctl", ["stop", cfg.guardianService]);
  s.trial.backup = backupData(cfg, `before-${to}`);
  step("starting-guardian");
  pointAt(p.current, dir);
  const since = Date.now();
  must("systemctl", ["start", cfg.guardianService]);
  const ready = await guardianReady(cfg, dir, since);
  if (!ready.ok) throw new Failure(`the guardian of ${to} is not ready: ${ready.detail}`);
  log(`guardian of ${to} ${ready.detail}`);
  step("switching-web");
  carryAssets(linkTarget(p.web), path.join(dir, "web", "dist"));
  pointAt(p.web, path.join(dir, "web", "dist"));
  step("starting-services");
  await applyServices(cfg, leaving, releaseServices(cfg, dir), { label: to, mmBaseline });
}

/**
 * Switches back to `to` after a failed switch. The previous release normally starts on the data as it is. If its
 * guardian does not get ready (for example because a newer release wrote state it refuses: state version), data/ is
 * restored from the backup taken before the switch and the guardian is started again. Throws when that fails too.
 */
async function switchBack(cfg, s, to, reason) {
  const p = paths(cfg), dir = releaseDir(cfg, to);
  // the services of the release being left: from the release on trial, else from the current link
  const leaving = releaseServices(cfg, s.trial?.id && fs.existsSync(releaseDir(cfg, s.trial.id)) && s.trial.id !== to ? releaseDir(cfg, s.trial.id) : linkTarget(p.current));
  log(`switching back to ${to}: ${reason}`);
  // stop the services that `to` does not run while their unit files are still installed, then put the old files back
  const target = new Set(releaseServices(cfg, dir).map((x) => x.unit));
  for (const x of leaving) if (!target.has(x.unit) && unitExists(cfg, x.unit)) { run("systemctl", ["disable", "--now", x.unit]); log(`stopped and disabled ${x.unit}`); }
  restoreHostFiles(s.trial?.hostFiles);
  run("systemctl", ["stop", cfg.guardianService]);
  pointAt(p.current, dir);
  let since = Date.now();
  run("systemctl", ["start", cfg.guardianService]);
  let ready = await guardianReady(cfg, dir, since);
  if (!ready.ok && s.trial?.backup && fs.existsSync(s.trial.backup)) {
    log(`the guardian of ${to} is not ready on the current data (${ready.detail}); restoring data from ${s.trial.backup}`);
    run("systemctl", ["stop", cfg.guardianService]);
    const aside = `${p.data}.failed-${Date.now()}`;
    fs.renameSync(p.data, aside);
    must("cp", ["-a", s.trial.backup, p.data]);
    log(`the data written since the backup is kept in ${aside}`);
    since = Date.now();
    run("systemctl", ["start", cfg.guardianService]);
    ready = await guardianReady(cfg, dir, since);
  }
  if (!ready.ok) throw new Failure(`ROLLBACK FAILED: the guardian of ${to} is not ready either: ${ready.detail}`, EXIT.ROLLBACK_FAILED);
  pointAt(p.web, path.join(dir, "web", "dist"));
  // restore the units first (above), then the services of `to`; a failure here does not undo the guardian
  try { await applyServices(cfg, leaving, releaseServices(cfg, dir), { label: to, check: false }); }
  catch (e) { log(`the services of ${to} did not all start: ${e.message}`); }
}

/** Every market is quiet and the running release healthy: a switch may start. Returns null, or why not. */
export function blocker(cfg, { force = false } = {}) {
  if (force) return null;
  const h = json(http(`${cfg.api}/health`, { timeout: 5 }));
  if (h?.ok !== true) return `the running guardian is not healthy (${h ? `ok=${h.ok}` : "no answer"})`;
  const markets = json(http(`${cfg.api}/markets`, { timeout: 5 }));
  if (!Array.isArray(markets)) return "GET /markets does not answer";
  const busy = markets.find((m) => cfg.busyPhases.includes(m.phase));
  return busy ? `market ${busy.slug ?? busy.id} phase ${busy.phase}` : null;
}

async function activate(cfg, args) {
  const waitMs = (args.waitMinutes ?? 0) * 60_000, t0 = Date.now();
  for (;;) {
    const s = readState(cfg);
    if (s.trial) throw new Failure(`release ${s.trial.id} is on trial; confirm or roll it back first`);
    if (!s.pending) { log("nothing pending"); return EXIT.OK; }
    if (s.pending === currentId(cfg)) { s.pending = null; writeState(cfg, s); log("the pending release is already current"); return EXIT.OK; }
    const why = blocker(cfg, { force: args.force });
    if (!why) break;
    if (Date.now() - t0 >= waitMs) {
      s.deferredAt = new Date().toISOString();
      record(s, "deferred", { id: s.pending, reason: why });
      writeState(cfg, s);
      return EXIT.DEFERRED;
    }
    log(`waiting: ${why}`);
    await sleep(15_000);
  }
  // The timer's own step may hold the lock for a moment: wait for it (up to 3 minutes) instead of failing.
  for (const until = Date.now() + 180_000; ;) {
    try { return await withLock(cfg, () => activateLocked(cfg, args)); }
    catch (e) { if (!(e instanceof Failure && e.code === EXIT.BUSY) || Date.now() > until) throw e; log(`waiting for the lock: ${e.message}`); await sleep(5_000); }
  }
}

async function activateLocked(cfg, args) {
  const s = readState(cfg);
  const to = s.pending, from = currentId(cfg);
  if (!to || to === from) return EXIT.OK;
  const why = blocker(cfg, { force: args.force });
  if (why) { s.deferredAt = new Date().toISOString(); record(s, "deferred", { id: to, reason: why }); writeState(cfg, s); return EXIT.DEFERRED; }
  if (!fs.existsSync(releaseDir(cfg, to))) throw new Failure(`release ${to} is not installed`);
  const maker = makerState(cfg, releaseServices(cfg, linkTarget(paths(cfg).current)));
  const mmBaseline = maker?.expected ? maker.quoting : null;
  s.trial = { id: to, from, phase: "starting", startedAt: new Date().toISOString(), deadline: null, mmBaseline };
  record(s, "switch started", { id: to, from });
  writeState(cfg, s);
  try {
    await switchTo(cfg, s, to, { mmBaseline });
    const checks = runChecks(cfg, { expect: { release: to }, mmBaseline });
    log(`checks of ${to}:\n${summary(checks)}`);
    const bad = failedCritical(checks);
    if (bad.length) throw new Failure(`checks failed: ${bad.map((c) => `${c.name} (${c.detail})`).join("; ")}`);
  } catch (e) {
    return await rollbackFrom(cfg, s, `${e.message}`);
  }
  s.trial.phase = "trial";
  s.trial.deadline = new Date(Date.now() + cfg.trialMinutes * 60_000).toISOString();
  s.pending = null; delete s.stagedAt; delete s.deferredAt;
  record(s, "on trial", { id: to, deadline: s.trial.deadline });
  writeState(cfg, s);
  return EXIT.OK;
}

/** Switches back from the release on trial to the release it replaced, and marks it failed. */
async function rollbackFrom(cfg, s, reason) {
  const t = s.trial, back = t.from;
  if (!back || !fs.existsSync(releaseDir(cfg, back))) {
    s.alert = { at: new Date().toISOString(), message: `release ${t.id} failed (${reason}) and there is no release to switch back to` };
    record(s, "rollback impossible", { id: t.id, reason });
    writeState(cfg, s);
    throw new Failure(s.alert.message, EXIT.ROLLBACK_FAILED);
  }
  try {
    await switchBack(cfg, s, back, reason);
  } catch (e) {
    s.alert = { at: new Date().toISOString(), message: e.message };
    record(s, "rollback failed", { id: t.id, to: back, reason, error: e.message });
    writeState(cfg, s);
    throw e instanceof Failure ? e : new Failure(e.message, EXIT.ROLLBACK_FAILED);
  }
  s.failed = [...new Set([...(s.failed ?? []), t.id])].slice(-20);
  if (s.pending === t.id) s.pending = null;
  s.trial = null;
  s.alert = { at: new Date().toISOString(), message: `release ${t.id} failed and ${back} runs again: ${reason}` };
  record(s, "rolled back", { id: t.id, to: back, reason });
  writeState(cfg, s);
  return EXIT.ROLLED_BACK;
}

async function confirm(cfg, args) {
  const id = args.positional[0];
  if (!ID_RE.test(id ?? "")) throw new Failure("confirm needs a release id");
  return withLock(cfg, async () => {
    const s = readState(cfg);
    if (s.trial?.id !== id) {
      if (s.confirmed === id) { log(`${id} is already confirmed`); return EXIT.OK; }
      throw new Failure(`release ${id} is not on trial (on trial: ${s.trial?.id ?? "none"})`);
    }
    if (s.trial.phase !== "trial") throw new Failure(`release ${id} is still switching (${s.trial.phase})`);
    s.previous = s.confirmed && s.confirmed !== id ? s.confirmed : s.previous;
    s.confirmed = id;
    s.trial = null;
    s.alert = null;
    record(s, "confirmed", { id, by: args.by ?? "deploy workflow" });
    writeState(cfg, s);
    prune(cfg, s);
    return EXIT.OK;
  });
}

async function rollback(cfg, args) {
  return withLock(cfg, async () => {
    const s = readState(cfg);
    if (s.trial) return rollbackFrom(cfg, s, args.reason ?? "rolled back by request");
    const to = args.positional[0] ?? s.previous;
    if (!to || !ID_RE.test(to) || !fs.existsSync(releaseDir(cfg, to))) throw new Failure(`no release to roll back to (${to ?? "none"})`);
    const from = currentId(cfg);
    if (to === from) throw new Failure(`${to} is already current`);
    // The copy of data/ taken when `from` was switched on: restored if `to` cannot read what `from` wrote.
    const p = paths(cfg), copies = fs.existsSync(p.backups) ? fs.readdirSync(p.backups).filter((d) => d.endsWith(`-before-${from}`)).sort() : [];
    s.trial = { id: to, from, phase: "manual-rollback", startedAt: new Date().toISOString(), deadline: null, backup: copies.length ? path.join(p.backups, copies.at(-1)) : null };
    writeState(cfg, s);
    try {
      await switchBack(cfg, s, to, args.reason ?? "rolled back by request");
    } catch (e) {
      // the target does not run: go back to what ran
      s.trial = { id: to, from, phase: "manual-rollback-failed", startedAt: s.trial.startedAt, deadline: null, backup: null };
      try { await switchBack(cfg, s, from, `manual rollback to ${to} failed: ${e.message}`); }
      catch (e2) { s.alert = { at: new Date().toISOString(), message: e2.message }; s.trial = null; writeState(cfg, s); throw new Failure(e2.message, EXIT.ROLLBACK_FAILED); }
      s.trial = null; s.alert = { at: new Date().toISOString(), message: `manual rollback to ${to} failed; ${from} runs again: ${e.message}` };
      record(s, "manual rollback failed", { to, from, error: e.message });
      writeState(cfg, s);
      return EXIT.ROLLED_BACK;
    }
    s.previous = from; s.confirmed = to; s.trial = null; s.alert = null;
    record(s, "rolled back by request", { to, from, reason: args.reason ?? null });
    writeState(cfg, s);
    return EXIT.OK;
  });
}

/** The timer's step (every minute, and two minutes after boot). Never waits for a busy market. A step that another
 *  deployment step holds the lock for is skipped: the timer tries again a minute later. */
async function auto(cfg) {
  try {
    const code = await autoStep(cfg);
    return code === EXIT.DEFERRED ? EXIT.OK : code;
  } catch (e) {
    if (e instanceof Failure && e.code === EXIT.BUSY) { log(`skipped: ${e.message}`); return EXIT.OK; }
    throw e;
  }
}
async function autoStep(cfg) {
  const s = readState(cfg);
  if (s.trial) {
    const t = s.trial;
    if (t.phase !== "trial") {
      // a switch was interrupted (VM restart, killed unit): finish it by checking, then keep or switch back
      return withLock(cfg, async () => {
        const st = readState(cfg);
        if (!st.trial || st.trial.phase === "trial") return EXIT.OK;
        log(`an interrupted switch to ${st.trial.id} (${st.trial.phase}) is finished now`);
        return rollbackFrom(cfg, st, `the switch was interrupted during ${st.trial.phase}`);
      });
    }
    if (Date.parse(t.deadline) > Date.now()) return EXIT.OK;
    return withLock(cfg, async () => {
      const st = readState(cfg);
      if (!st.trial || st.trial.id !== t.id) return EXIT.OK;
      const checks = runChecks(cfg, { expect: { release: t.id }, mmBaseline: t.mmBaseline });
      log(`trial of ${t.id} ended without confirmation; checks:\n${summary(checks)}`);
      const bad = failedCritical(checks);
      if (bad.length) return rollbackFrom(cfg, st, `no confirmation and the checks failed: ${bad.map((c) => c.name).join(", ")}`);
      st.previous = st.confirmed && st.confirmed !== t.id ? st.confirmed : st.previous;
      st.confirmed = t.id; st.trial = null; st.alert = null;
      record(st, "confirmed", { id: t.id, by: "auto after the trial (no browser smoke test ran)" });
      writeState(cfg, st);
      return EXIT.OK;
    });
  }
  // Only a release whose activation was deferred, or one left staged for 30 minutes (its workflow did not get to
  // activate it): a freshly staged release belongs to the workflow, which activates it and runs the external checks.
  const orphaned = s.stagedAt && Date.now() - Date.parse(s.stagedAt) > 30 * 60_000;
  if (s.pending && s.pending !== currentId(cfg) && !(s.failed ?? []).includes(s.pending) && (s.deferredAt || orphaned)) {
    const why = blocker(cfg);
    if (why) { log(`pending ${s.pending} waits: ${why}`); return EXIT.OK; }
    const code = await activate(cfg, { waitMinutes: 0 });
    if (code !== EXIT.OK) return code;
    // no deploy workflow waits for this switch: confirm on the local checks right away
    const st = readState(cfg);
    if (st.trial?.phase === "trial") return confirm(cfg, { positional: [st.trial.id], by: "auto (deferred deployment, local and HTTPS checks)" });
  }
  return EXIT.OK;
}

// ---------------------------------------------------------------------------------------------------------- prune
export function pruneList(entries, keep, protect) {
  const sorted = [...entries].sort().reverse(), out = [];
  let kept = 0;
  for (const e of sorted) { if (protect.has(e)) continue; if (kept < keep) { kept++; continue; } out.push(e); }
  return out;
}
function prune(cfg, s) {
  const p = paths(cfg);
  const protect = new Set([currentId(cfg), s.confirmed, s.previous, s.pending, s.trial?.id, s.trial?.from, path.basename(path.dirname(path.dirname(linkTarget(p.web) ?? "/x/x")))].filter(Boolean));
  const releases = fs.existsSync(p.releases) ? fs.readdirSync(p.releases).filter((d) => ID_RE.test(d)) : [];
  for (const r of pruneList(releases, Math.max(0, cfg.keepReleases - protect.size), protect)) {
    fs.rmSync(releaseDir(cfg, r), { recursive: true, force: true });
    log(`removed old release ${r}`);
  }
  for (const d of fs.existsSync(p.releases) ? fs.readdirSync(p.releases).filter((d) => d.endsWith(".staging")) : []) fs.rmSync(path.join(p.releases, d), { recursive: true, force: true });
  const backups = fs.existsSync(p.backups) ? fs.readdirSync(p.backups).filter((d) => /^\d{8}T\d{6}Z-/.test(d)) : [];
  const keepBackup = new Set([s.trial?.backup ? path.basename(s.trial.backup) : null].filter(Boolean));
  for (const b of pruneList(backups, cfg.keepBackups, keepBackup)) fs.rmSync(path.join(p.backups, b), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------------------- backup
/** Daily copy of data/ while the guardian runs: SQLite stores through VACUUM INTO (a consistent copy of a database in
 *  use), the other files as they are (the guardian writes them atomically). Keeps the last 7 days. */
async function backup(cfg) {
  const { DatabaseSync } = await import("node:sqlite");
  const p = paths(cfg), day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const root = path.join(p.backups, "daily"), dest = path.join(root, day), tmp = `${dest}.partial`;
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { mode: 0o700 });
  for (const f of fs.readdirSync(p.data)) {
    const from = path.join(p.data, f);
    if (/\.sqlite-(wal|shm)$/.test(f) || /\.lock$/.test(f)) continue;
    if (f.endsWith(".sqlite")) {
      const db = new DatabaseSync(from, { readOnly: true });
      try { db.exec(`VACUUM INTO '${path.join(tmp, f).replace(/'/g, "''")}'`); } finally { db.close(); }
    } else must("cp", ["-a", from, path.join(tmp, f)]);
  }
  must("chown", ["-R", `${cfg.appUser}:${cfg.appUser}`, tmp]);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  for (const old of pruneList(fs.readdirSync(root).filter((d) => /^\d{8}$/.test(d)), 7, new Set())) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  log(`daily backup of ${p.data} in ${dest}`);
  return EXIT.OK;
}

// ---------------------------------------------------------------------------------------------------------- main
export function parseArgs(argv) {
  const a = { positional: [], force: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--force") a.force = true;
    else if (x === "--wait-minutes") a.waitMinutes = Number(argv[++i]);
    else if (x === "--reason") a.reason = argv[++i];
    else if (x === "--remote") a.remote = argv[++i];
    else if (x === "--expect-sha") a.expectSha = argv[++i];
    else if (x === "--expect-release") a.expectRelease = argv[++i];
    else if (x.startsWith("--")) throw new Failure(`unknown option ${x}`);
    else a.positional.push(x);
  }
  if (a.waitMinutes !== undefined && !(a.waitMinutes >= 0 && a.waitMinutes <= 360)) throw new Failure("--wait-minutes must be between 0 and 360");
  if (a.remote !== undefined && !/^https:\/\/[a-z0-9.-]+$/.test(a.remote)) throw new Failure("--remote must be an https origin");
  if (a.expectSha !== undefined && !SHA1_RE.test(a.expectSha)) throw new Failure("--expect-sha must be a full commit sha");
  if (a.expectRelease !== undefined && !ID_RE.test(a.expectRelease)) throw new Failure("--expect-release must be a release id");
  if (a.reason !== undefined) a.reason = String(a.reason).slice(0, 300);
  return a;
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const args = parseArgs(rest);
  if (cmd === "check" && args.remote) {
    // from the deploy workflow: no local configuration needed
    const cfg = { ...DEFAULTS, mmService: null };
    const checks = runChecks(cfg, { remote: args.remote, expect: { sha: args.expectSha, release: args.expectRelease } });
    console.log(summary(checks));
    return failedCritical(checks).length ? EXIT.FAIL : EXIT.OK;
  }
  const cfg = loadConfig();
  if (["stage", "activate", "confirm", "rollback", "auto", "backup", "ack"].includes(cmd)) {
    fs.mkdirSync(paths(cfg).deploy, { recursive: true, mode: 0o755 });
    logFile = path.join(paths(cfg).deploy, "deploy.log");
    // the timer's idle runs (every minute) leave no line; anything auto does is logged by the step itself
    if (cmd !== "auto") log(`ballmark-deploy ${cmd} ${rest.join(" ")} (process ${process.pid}, caller ${process.env.CALLER || process.env.SUDO_USER || "root"})`);
    if (!fs.existsSync(paths(cfg).status)) writeState(cfg, readState(cfg));
  }
  switch (cmd) {
    case "stage": return stage(cfg, args);
    case "activate": return activate(cfg, args);
    case "confirm": return confirm(cfg, args);
    case "rollback": return rollback(cfg, args);
    case "auto": return auto(cfg);
    case "backup": return backup(cfg);
    case "ack": return withLock(cfg, async () => {
      const s = readState(cfg);
      if (!s.alert) { log("no alert"); return EXIT.OK; }
      record(s, "alert acknowledged", { alert: s.alert.message });
      s.alert = null;
      writeState(cfg, s);
      return EXIT.OK;
    });
    case "check": {
      const checks = runChecks(cfg, { expect: { sha: args.expectSha, release: args.expectRelease } });
      console.log(summary(checks));
      return failedCritical(checks).length ? EXIT.FAIL : EXIT.OK;
    }
    case "status": console.log(JSON.stringify({ current: currentId(cfg), ...readState(cfg) }, null, 1)); return EXIT.OK;
    default: throw new Failure("usage: ballmark-deploy stage <file> <sha256> | activate [--wait-minutes N] [--force] | confirm <id> | rollback [<id>] [--reason text] | auto | ack | check [--remote https://host] [--expect-sha sha] | status");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    log(`ERROR: ${e.message}`);
    if (!(e instanceof Failure)) console.error(e.stack);
    process.exit(e instanceof Failure ? e.code : EXIT.FAIL);
  });
}
