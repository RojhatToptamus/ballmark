#!/usr/bin/env bash
# Start a clean local validator. All local chain state and the records that point into it are discarded.
# Uses AGAVE_BIN if set, else .tools/agave (see scripts/install-agave.sh), else solana-test-validator on PATH.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "${AGAVE_BIN:-}" ]; then VALIDATOR="$AGAVE_BIN/solana-test-validator"
elif [ -x "$ROOT/.tools/agave/solana-release/bin/solana-test-validator" ]; then VALIDATOR="$ROOT/.tools/agave/solana-release/bin/solana-test-validator"
else VALIDATOR="$(command -v solana-test-validator || true)"; fi
if [ -z "$VALIDATOR" ] || [ ! -x "$VALIDATOR" ]; then
  echo "solana-test-validator not found. Run: bash scripts/install-agave.sh   (or set AGAVE_BIN)"
  exit 1
fi
DATA="${BALLMARK_DATA:-$ROOT/data}"
mkdir -p "$DATA"
rm -f "$DATA/programs.localnet.json" "$DATA/deployment.localnet.json" "$DATA/guardian-state.localnet.json" "$DATA/transfer-claims.localnet.json"
# 1,000,000 shreds keep roughly 45 to 55 minutes of history under test load, so that an indexer a few minutes behind
# loses nothing. 10,000 kept only about 30 seconds after each cleanup (measured 2026-12-03; see README).
exec "$VALIDATOR" --reset --quiet --ledger "$DATA/ledger" --rpc-port 8899 --limit-ledger-size 1000000
