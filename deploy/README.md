# Hosting on one server

This folder holds a simple public deployment of Ballmark for a test network: one small Linux server runs the guardian
(cranks, keeper, relay, indexer, HTTP API, test faucet), the optional test market maker, and Caddy. Caddy serves the
static web build, forwards `/api` to the guardian and gets the TLS certificate by itself. systemd starts all three at
boot and restarts them when they stop. There is no container, no database server and no other service. The guardian
keeps its state in SQLite and JSON files in one data directory.

| File | Use |
|---|---|
| `Caddyfile` | TLS, the web app, and `/api` to the guardian |
| `ballmark-guardian.service` | The guardian, one market |
| `ballmark-mm.service` | The test market maker (optional) |
| `guardian.env.example`, `mm.env.example` | The environment of the two services |

## What you need

- A server with 2 vCPU, 2 to 4 GB of memory and 20 GB of disk, running Debian 12 or Ubuntu 24.04, with ports 80 and 443
  open. The guardian does not run a validator, so a small virtual server is enough.
- A domain name, or a subdomain, with an A record (and an AAAA record if the server has IPv6) that points at the server.
- A private devnet RPC endpoint for the guardian. The public endpoint limits the request rate (see "Devnet" in the
  top-level `README.md`).
- A Sepolia RPC endpoint for the relay.
- The deployment's data directory (`deployment.devnet.json`, `programs.devnet.json` and the stores) and the admin
  keypair of the market, from the machine that ran `pnpm bootstrap`.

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

3. Get the code and build the web app. The repository is private: give the server a read-only deploy key on GitHub, or
   copy a checkout with `rsync` (without `.keys/`, `data/` and `.env`). Set `VITE_PROGRAM_PERCOLATOR` and `VITE_PROGRAM_LIMIT_MATCHER` to the
   deployment's program ids, so that the app refuses a configuration that names other programs:

   ```bash
   sudo -u ballmark git clone https://github.com/RojhatToptamus/ballmark.git /opt/ballmark/app
   cd /opt/ballmark/app && sudo -u ballmark pnpm install --frozen-lockfile
   sudo -u ballmark env VITE_PROGRAM_PERCOLATOR=<core id> VITE_PROGRAM_LIMIT_MATCHER=<LimitMatcher id> pnpm web:build
   ```

4. Copy the data directory into `/opt/ballmark/data` and the admin keypair into `/opt/ballmark/keys`, with mode 600 for
   every file and owner `ballmark`. Copy them over SSH (`scp`), never through a chat or a repository.

5. Write `/opt/ballmark/guardian.env` from `guardian.env.example` (and `/opt/ballmark/mm.env` from `mm.env.example` for
   the market maker). Set mode 600 and owner `ballmark` on both files.

6. Install the services and the Caddy configuration. In `deploy/Caddyfile`, replace `ballmark.example.org` with the domain
   first:

   ```bash
   cp /opt/ballmark/app/deploy/*.service /etc/systemd/system/
   cp /opt/ballmark/app/deploy/Caddyfile /etc/caddy/Caddyfile
   systemctl daemon-reload && systemctl enable --now ballmark-guardian caddy
   ```

7. Make sure that the site answers: `curl https://<domain>/api/health` must return `"ok":true`.

8. Market maker, optional. Fund it once, then start it:

   ```bash
   cd /opt/ballmark/app && sudo -u ballmark env $(grep -v '^#' /opt/ballmark/guardian.env | xargs) $(grep -v '^#' /opt/ballmark/mm.env | xargs) node --import tsx scripts/market-maker.ts fund 5000
   systemctl enable --now ballmark-mm
   ```

## Operate

- Logs: `journalctl -u ballmark-guardian -f`, `journalctl -u ballmark-mm -f`.
- Restart: `systemctl restart ballmark-guardian`. A restart needs no other step: the guardian continues an assertion,
  a delivery, a walk and a deficit reset from its data directory and the chain (`pnpm test:oracle-recovery`,
  `pnpm test:recovery`).
- Update: `git pull`, `pnpm install --frozen-lockfile`, `pnpm web:build`, then restart both services. Stop the market
  maker first if the update changes its rules.
- Back up `/opt/ballmark/data` regularly. If it is lost, the guardian does not know that the market was opened.
- A crank at least every 9,000 slots (about an hour) keeps trading possible. If the server is down longer, the first
  crank after it comes back restores trading.

## What this deployment does not give

- One server and one guardian. Nothing takes over automatically if the server fails, although anybody can crank and
  relay.
- The admin key and the EVM key are files on the server. Whoever controls the server controls the market's admin rights.
- No monitoring or alerting beyond systemd's restarts. Watch `GET /api/health` from outside if the demo matters.
