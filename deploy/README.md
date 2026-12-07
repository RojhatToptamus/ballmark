# Hosting on one server

This folder holds a simple public deployment of Ballmark for a test network: one small Linux server runs the guardian
(cranks, keeper, relay, indexer, HTTP API, test faucet), the optional test market makers and activity bots, and Caddy. Caddy serves the
static web build, forwards `/api` to the guardian and gets the TLS certificate by itself. systemd starts all three at
boot and restarts them when they stop. There is no container, no database server and no other service. The guardian
keeps its state in SQLite and JSON files in one data directory.

| File | Use |
|---|---|
| `Caddyfile` | TLS, the web app, and `/api` to the guardian |
| `ballmark-guardian.service` | The guardian, every market. Before it starts, it creates the markets of `deploy/markets.json` that have no record yet |
| `ballmark-agents.service` | Two test market makers and two activity bots per market (`agents/README.md`) |
| `ballmark-agents-setup.service` | One-shot, without a sandbox: creates the agents' state folder and copies the RPC line of `guardian.env` into memory for them. The agents unit requires it |
| `guardian.env.example`, `agents.env.example` | The environment of the services. The agents get only `agents.env` (the RPC endpoint), never `guardian.env` |
| `production.env` | Non-secret tuning shipped with each release; `guardian.env` is loaded after it |
| `services.json` | The services of a release and their health URLs, for the deploy tool |

## What you need

- A server with 2 vCPU, 2 to 4 GB of memory and 20 GB of disk, running Debian 12 or Ubuntu 24.04, with ports 80 and 443
  open. The guardian does not run a validator, so a small virtual server is enough.
- A domain name, or a subdomain, with an A record (and an AAAA record if the server has IPv6) that points at the server.
- A private devnet RPC endpoint for the guardian. The public endpoint limits the request rate (see "Devnet deployment" in
  [`docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md)).
- A Sepolia RPC endpoint for the relay.
- The deployment's data directory (the market records in `markets/`, `programs.devnet.json` and the stores) and the
  admin keypair, from the machine that created the markets.

## Install

Run these steps as root on the server. Each step depends on the one before it.

1. Install Node 22, pnpm, git and Caddy:

   ```bash
   apt-get update && apt-get install -y git curl debian-keyring debian-archive-keyring apt-transport-https
   curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs && npm install -g pnpm
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
   apt-get update && apt-get install -y caddy
   ```

2. Create the service user and the folders:

   ```bash
   useradd --system --home /opt/ballmark --shell /usr/sbin/nologin ballmark
   mkdir -p /opt/ballmark/data /opt/ballmark/keys && chown -R ballmark: /opt/ballmark && chmod 700 /opt/ballmark/keys /opt/ballmark/data
   ```

3. Get the code and build the web app. Clone the repository (a private copy needs a read-only deploy key on GitHub), or
   copy a checkout with `rsync` (without `.keys/`, `data/` and `.env`). Set `VITE_PROGRAM_PERCOLATOR` and `VITE_PROGRAM_LIMIT_MATCHER` to the
   deployment's program ids, so that the app refuses a configuration that names other programs:

   ```bash
   sudo -u ballmark git clone https://github.com/RojhatToptamus/ballmark.git /opt/ballmark/app
   cd /opt/ballmark/app && sudo -u ballmark pnpm install --frozen-lockfile
   sudo -u ballmark env VITE_PROGRAM_PERCOLATOR=<core id> VITE_PROGRAM_LIMIT_MATCHER=<LimitMatcher id> pnpm web:build
   ```

4. Copy the data directory into `/opt/ballmark/data` and the admin keypair into `/opt/ballmark/keys`, with mode 600 for
   every file and owner `ballmark`. Copy them over SSH (`scp`), never through a chat or a repository.

5. Write `/opt/ballmark/guardian.env` from `guardian.env.example` (and, optionally, `/opt/ballmark/agents.env` from
   `agents.env.example`). Set mode 600 and owner `ballmark` on both files.

6. Install the services and the Caddy configuration. In `deploy/Caddyfile`, replace `ballmark.example.org` with the domain
   first:

   ```bash
   cp /opt/ballmark/app/deploy/*.service /etc/systemd/system/
   cp /opt/ballmark/app/deploy/Caddyfile /etc/caddy/Caddyfile
   systemctl daemon-reload && systemctl enable --now ballmark-guardian caddy
   ```

7. Make sure that the site answers: `curl https://<domain>/api/health` must return `"ok":true`.

   Then switch to the release layout and install the deploy tool, the timers and the Caddy drop-in once:
   `sudo DOMAIN=<domain> MIGRATE_ID=<14 digits>-000000000000 SA_USER=<OS Login user of the deploy account> bash deploy/install-host.sh`.
   From then on, merges into `main` deploy (see "Automatic deployment").

8. Agents, optional: `systemctl enable --now ballmark-agents-setup ballmark-agents`. They fund themselves from the public faucet
   (`agents/README.md`).

## Automatic deployment

A merge into `main` deploys the web app and the backend to the server. Nobody needs to log in or restart anything.
Blockchain programs and markets are never deployed or upgraded by this: that stays manual (`programs/README.md`).

| Step | Where | What happens |
|---|---|---|
| 1 | GitHub Actions (`.github/workflows/ci.yml`) | On the merged revision: typecheck, unit and web tests, the chain suites on a local validator with a Sepolia fork, the browser tests. The job `ci-ok` passes only if every job passed. The web app is built here and packed with the commit into `ballmark-<time>-<sha>.tgz`. |
| 2 | `deploy` job | Signs in to Google Cloud with Workload Identity Federation (no stored key), copies the release over SSH through IAP with OS Login, and runs `ballmark-deploy stage`: checksum, unpack into `releases/<id>`, `pnpm install`, and the release's configuration check (`GUARDIAN_CHECK_CONFIG=1`) with the server's `guardian.env`. A release whose guardian would not start on this server is refused here. The running release is not touched. |
| 3 | `ballmark-deploy activate` | Waits up to 45 minutes while the market is in a transfer fixing, a deficit reset or a wind-down, or while the running guardian is unhealthy. Then: graceful guardian stop, copy of `data/` to `backups/`, atomic switch of `current`, guardian start, readiness check, atomic switch of the web app, the background services of `deploy/services.json` (the agents) started and checked, the checks below. Any failure switches back at once. |
| 4 | `deploy` job | Checks from outside (`ballmark-deploy check --remote`) and browser smoke tests (`web/smoke`) against the public site. Pass: `confirm`. Fail: `rollback`. |
| 5 | `ballmark-deploy-auto.timer` (every minute) | A release on trial that is not confirmed within 20 minutes (workflow cancelled, runner lost) is checked again and confirmed or rolled back. A switch that was interrupted (killed process, VM restart) is rolled back. A deployment deferred in step 3 is applied as soon as the market is quiet, with the same checks and rollback. A freshly staged release is left to its workflow; one left staged for 30 minutes is applied. |

The checks (`ballmark-deploy check` prints them): guardian health and readiness, indexer lag, market state, oracle
freshness (below 600 slots), configuration and program ids, order book, markets list, mark history, market maker
service and quotes (critical when it quoted before the switch), the web app, every asset it references, an app route,
the served `release.json`, and the API through Caddy.

During a switch the guardian is stopped for about 10 seconds. A new guardian that keeps exiting fails the switch after two restarts by systemd, so a failed release is rolled back within about half a minute. Caddy holds API requests for up to 20 seconds
while it cannot connect (`lb_try_duration`), so most requests wait instead of failing. The web app is switched only
after the new guardian is ready, and the previous release's hashed assets stay available.

### Layout on the server

| Path | Content | Changed by a deployment |
|---|---|---|
| `/opt/ballmark/releases/<id>/` | one release: code, `node_modules`, `web/dist`. The last five are kept, and every release still referenced. | added, pruned |
| `/opt/ballmark/current`, `/opt/ballmark/web/current` | links to the running release and its web build | switched atomically |
| `/opt/ballmark/data/` | guardian store, deployment records, claims, cursors, documents | never, except a restore during a rollback (below) |
| `/opt/ballmark/keys/`, `/opt/ballmark/*.env` | admin key, environment | never |
| `/opt/ballmark/backups/` | copy of `data/` before each switch (10 kept), `daily/` copies (7 kept) | added, pruned |
| `/opt/ballmark/deploy/` | `state.json`, `deploy.log`, `public/status.json` (served as `/deploy-status.json`) | written |
| `/usr/local/lib/ballmark/ballmark-deploy.mjs`, `/usr/local/sbin/ballmark-deploy` | the deploy tool | never: installed by hand with `install-host.sh` |

A release may bring new systemd unit files or a new Caddyfile in `deploy/`: the switch validates and installs them and a
rollback puts the previous ones back.

### Background services and settings

- `deploy/services.json` lists the services a release runs besides the guardian, each with an optional loopback health
  URL. At a switch, the tool installs their unit files, enables and restarts them after the guardian is ready, waits
  until each stays up and its health answers `ok`, and stops and disables the services of the previous release that the
  new one no longer lists. A rollback reverses this. A release without the file runs the market maker (`ballmark-mm`).
- The market maker check stays relative: it is critical only if the maker quoted before the switch. A health URL that
  reports `marketMaker: { quoting, expected }` replaces the reading of the order book.
- `deploy/production.env` holds non-secret settings (for example tick and poll intervals) and travels with the release.
  The units load it first, then `/opt/ballmark/guardian.env`, whose values win. Secrets stay in `guardian.env` on the
  server; to move a setting into the repository, remove it from `guardian.env` once. The configuration check at staging
  loads both files in the same order. A change to `ballmark-deploy.mjs` itself takes effect only after
`sudo bash deploy/install-host.sh` on the server.

### State written by a newer release

A rollback (automatic, or `ballmark-deploy rollback`) starts the previous release on the data as it is. If its guardian does not get ready on that data (for
example because the newer release wrote state it cannot read), the tool moves `data/` aside to `data.failed-<time>`,
restores the copy taken just before the switch, and starts the previous release again. The data written in between
stays in `data.failed-<time>` for inspection; the indexed history is read again from the chain. A change that makes
stored state unreadable for the previous release must therefore keep the old format readable, or say so in its pull
request.

### Operate

- Status: `sudo ballmark-deploy status`, `curl https://<domain>/deploy-status.json`, the Actions run of the merge.
- Logs: `journalctl -u ballmark-guardian -f`, `journalctl -u ballmark-agents -f`, `/opt/ballmark/deploy/deploy.log`.
- SSH: `gcloud compute ssh <vm> --zone <zone> --project <project> --tunnel-through-iap`. Port 22 is
  open only to Identity-Aware Proxy, and OS Login decides who may sign in.
- Roll back to the previous release: Actions, workflow "ci", the deploy job of an older merge "Re-run", or on the
  server `sudo ballmark-deploy rollback` (or `rollback <id>` for an older release in `releases/`).
- A deferred deployment needs nothing: the timer applies it when the market is quiet.
- After a failed deployment, `/deploy-status.json` carries an alert until the next confirmed release, so the uptime
  check keeps reporting it. Once you have read it: `sudo ballmark-deploy ack`.
- `ROLLBACK FAILED` in the log or an alert: the guardian of the previous release did not get ready either. The cause
  is usually outside the code (the RPC endpoint, the disk). Fix it, then `sudo ballmark-deploy rollback <known good id>`.
- Restart by hand only if needed: `systemctl restart ballmark-guardian`. SIGTERM is a graceful stop (running work
  finishes within 20 s); the guardian continues an assertion, a delivery, a fixing and a deficit reset from its data
  directory and the chain (`pnpm test:guardian-shutdown`, `pnpm test:oracle-recovery`, `pnpm test:recovery`).
- A crank at least every 9,000 slots (about an hour) keeps trading possible. If the server is down longer, the first
  crank after it comes back restores trading.

### Recovery and monitoring

- systemd restarts the guardian, the agents and Caddy after any crash, without a limit, and starts them at boot.
- Google Cloud Monitoring checks `/`, `/api/health` and `/deploy-status.json` every 5 minutes from several regions and
  sends an email when one fails from more than one region.
- `/api/health/ops` answers 503 when the operator must act (admin SOL below 2, relay ETH below 0.01, a stale oracle, a
  stuck transfer claim; levels in `OPS_*`). An uptime check on it turns those into the same email alert.
- The boot disk has a daily snapshot schedule (7 kept).

## What this deployment does not give

- One server and one guardian. Nothing takes over automatically if the server fails, although anybody can crank and
  relay.
- The admin key and the EVM key are files on the server. Whoever controls the server controls the market's admin rights.
- No staging server: a release is tested in CI and on the server it replaces, with automatic rollback.
- The uptime checks see HTTP answers, not whether the page's JavaScript runs. The browser smoke tests run once per
  deployment.
