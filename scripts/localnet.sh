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
# The Wormhole core program verifies the messages that carry verified transfer fees (docs/ORACLE.md). On a local
# validator it runs at its devnet address with a test guardian (src/oracle/test-guardian.ts).
WORMHOLE_SO="$ROOT/.tools/wormhole/wormhole_core.so"
if [ ! -f "$WORMHOLE_SO" ]; then echo "Wormhole core program not found. Run: bash scripts/install-wormhole.sh"; exit 1; fi
# LOCALNET_RPC_PORT moves the validator off the default ports (RPC, then faucet +1, gossip +2, dynamic range above),
# so that two checkouts can each run one (the websocket port is RPC + 1). Set SOLANA_RPC_URL to match.
PORT="${LOCALNET_RPC_PORT:-8899}"
EXTRA=()
if [ "$PORT" != "8899" ]; then EXTRA=(--faucet-port "$((PORT + 2))" --gossip-port "$((PORT + 3))" --dynamic-port-range "$((PORT + 10))-$((PORT + 40))"); fi
# LOCALNET_TICKS_PER_SLOT shortens the slot for test runs (CI uses 16: about 130 ms per slot instead of about 400 ms).
# Programs and the guardian count slots, so only wall time changes. Unset, the validator's default applies.
if [ -n "${LOCALNET_TICKS_PER_SLOT:-}" ]; then EXTRA+=(--ticks-per-slot "$LOCALNET_TICKS_PER_SLOT"); fi
exec "$VALIDATOR" --reset --quiet --ledger "$DATA/ledger" --rpc-port "$PORT" --limit-ledger-size 1000000 \
  --bpf-program 3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5 "$WORMHOLE_SO" ${EXTRA[@]+"${EXTRA[@]}"}
