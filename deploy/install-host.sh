#!/usr/bin/env bash
# Prepares the server for automatic deployments, or updates its deployment tooling. Run as root from a checkout of the
# repository on the server (or a copy of deploy/): sudo bash deploy/install-host.sh. Safe to run again: every step
# checks what is there first, and nothing restarts the guardian or the market maker.
#
#   DOMAIN=example.org  the site's domain (first run; later runs read it from /etc/ballmark/deploy.json)
#   SA_USER=sa_123...   the OS Login user of the deploy service account (sudoers); leave unset to skip sudoers
#   MIGRATE_ID=<id>     first run only: the release id for the code in /opt/ballmark/app (<14 digits>-<12 hex>)
#
# What it does: directories of the release layout; the deploy tool and its wrapper; the systemd units in deploy/ (the
# guardian, the background services, the deployment timer and the daily backup); the Caddy configuration and its systemd drop-in;
# /etc/ballmark/deploy.json; a 1 GB swap file; on the first run, the move of /opt/ballmark/app into the layout.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BASE=/opt/ballmark
APP_USER=ballmark
say() { printf '== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
id "$APP_USER" >/dev/null 2>&1 || { echo "user $APP_USER does not exist (see deploy/README.md, Install)"; exit 1; }

if [ -z "${DOMAIN:-}" ] && [ -f /etc/ballmark/deploy.json ]; then DOMAIN="$(/usr/bin/node -e 'console.log(JSON.parse(require("fs").readFileSync("/etc/ballmark/deploy.json","utf8")).domain)')"; fi
[[ "${DOMAIN:-}" =~ ^[a-z0-9.-]+\.[a-z]+$ ]] || { echo "set DOMAIN=<the site's domain>"; exit 1; }

say "release layout"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$BASE/releases" "$BASE/web"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$BASE/backups"
install -d -o root -g root -m 755 "$BASE/deploy" "$BASE/deploy/public"

if [ ! -e "$BASE/current" ]; then
  [[ "${MIGRATE_ID:-}" =~ ^[0-9]{14}-[0-9a-f]{12}$ ]] || { echo "first run: set MIGRATE_ID=<14 digits>-<12 hex> for the code in $BASE/app"; exit 1; }
  [ -d "$BASE/app" ] && [ ! -L "$BASE/app" ] || { echo "$BASE/app is not a directory"; exit 1; }
  say "moving $BASE/app to releases/$MIGRATE_ID (the running processes keep their working directory)"
  mv "$BASE/app" "$BASE/releases/$MIGRATE_ID"
  ln -s "releases/$MIGRATE_ID" "$BASE/app"           # Caddy and the running units still name /opt/ballmark/app
  ln -s "releases/$MIGRATE_ID" "$BASE/current.tmp" && mv -T "$BASE/current.tmp" "$BASE/current"
  ln -s "../releases/$MIGRATE_ID/web/dist" "$BASE/web/current.tmp" && mv -T "$BASE/web/current.tmp" "$BASE/web/current"
fi

say "deploy tool"
install -d -m 755 /usr/local/lib/ballmark /etc/ballmark
install -m 644 "$HERE/ballmark-deploy.mjs" /usr/local/lib/ballmark/ballmark-deploy.mjs
install -m 755 "$HERE/ballmark-deploy" /usr/local/sbin/ballmark-deploy
if [ ! -f /etc/ballmark/deploy.json ]; then
  say "/etc/ballmark/deploy.json"
  # Public values only: the market maker's public key (the last 32 bytes of its keypair file) and the program ids
  # that the running guardian publishes in GET /config.
  MM_KEY="$(sed -n 's/^MM_KEYPAIR=//p' "$BASE/mm.env" 2>/dev/null | tail -1)"
  /usr/bin/node - "$MM_KEY" "$DOMAIN" <<'JS' > /etc/ballmark/deploy.json
const fs = require("fs");
const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (bytes) => { let n = BigInt("0x" + Buffer.from(bytes).toString("hex")), s = ""; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const b of bytes) { if (b) break; s = "1" + s; } return s; };
const file = process.argv[2], domain = process.argv[3];
const mmOwner = file && fs.existsSync(file) ? b58(JSON.parse(fs.readFileSync(file, "utf8")).slice(32, 64)) : null;
(async () => {
  const config = await (await fetch("http://127.0.0.1:8787/config")).json();
  console.log(JSON.stringify({ site: `https://${domain}`, domain, mmOwner, expectPrograms: config.programs }, null, 1));
})().catch((e) => { console.error(`GET /config failed: ${e.message}`); process.exit(1); });
JS
  chmod 644 /etc/ballmark/deploy.json
fi

say "systemd units"
changed=0
for f in "$HERE"/*.service "$HERE"/*.timer; do
  u="$(basename "$f")"
  if ! cmp -s "$f" "/etc/systemd/system/$u"; then install -m 644 "$f" "/etc/systemd/system/$u"; changed=1; echo "installed $u"; fi
done
install -d -m 755 /etc/systemd/system/caddy.service.d
dropin="$(mktemp)"; sed "s/^Environment=BALLMARK_DOMAIN=DOMAIN$/Environment=BALLMARK_DOMAIN=$DOMAIN/" "$HERE/caddy-ballmark.conf" > "$dropin"
if ! cmp -s "$dropin" /etc/systemd/system/caddy.service.d/ballmark.conf; then
  install -m 644 "$dropin" /etc/systemd/system/caddy.service.d/ballmark.conf; changed=1; echo "installed the Caddy drop-in"
fi
rm -f "$dropin"
[ "$changed" = 0 ] || systemctl daemon-reload
systemctl enable --quiet ballmark-guardian caddy
# the background services of the running release (deploy/services.json; without it the market maker, if installed)
services="$(/usr/bin/node -e '
const fs = require("fs"), f = "/opt/ballmark/current/deploy/services.json";
const list = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).services.map((s) => s.unit) : (fs.existsSync("/etc/systemd/system/ballmark-mm.service") ? ["ballmark-mm"] : []);
console.log(list.filter((u) => u !== "ballmark-guardian" && /^[a-z][a-z0-9-]*$/.test(u)).join(" "));')"
for s in $services; do systemctl enable --quiet "$s"; done
systemctl enable --now --quiet ballmark-deploy-auto.timer ballmark-backup.timer

say "Caddy"
if ! cmp -s "$HERE/Caddyfile" /etc/caddy/Caddyfile; then
  BALLMARK_DOMAIN="$DOMAIN" caddy validate --config "$HERE/Caddyfile" --adapter caddyfile
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-$(date -u +%Y%m%dT%H%M%SZ)"
  install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
  # a restart, not a reload: Caddy reads BALLMARK_DOMAIN from its environment, which the drop-in changed
  systemctl restart caddy
  echo "installed the Caddyfile and restarted Caddy"
fi

if [ -n "${SA_USER:-}" ]; then
  say "sudoers for $SA_USER"
  [[ "$SA_USER" =~ ^sa_[0-9]+$ ]] || { echo "SA_USER must look like sa_<digits>"; exit 1; }
  tmp="$(mktemp)"; sed "s/^SA_USER /$SA_USER /" "$HERE/sudoers-ballmark-deploy" > "$tmp"
  visudo -cf "$tmp" >/dev/null && install -m 440 -o root -g root "$tmp" /etc/sudoers.d/ballmark-deploy; rm -f "$tmp"
fi

if ! swapon --show=NAME --noheadings 2>/dev/null | grep -q . && [ ! -f /swapfile ]; then
  say "1 GB swap file"
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -q vm.swappiness=10 && echo 'vm.swappiness=10' > /etc/sysctl.d/90-ballmark-swap.conf
fi

say "done"
/usr/local/sbin/ballmark-deploy status
