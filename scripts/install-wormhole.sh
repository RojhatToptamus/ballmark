#!/usr/bin/env bash
# Download the Wormhole core bridge program for the local validator: the program that verifies Wormhole messages on
# Solana devnet, copied as it is. scripts/localnet.sh loads it at the same address. Nothing is installed elsewhere.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ID="3u8hJUVTA4jH1wYAyUur7FFZVQ8H635K3tSHHF4ssjQ5"
OUT="$ROOT/.tools/wormhole/wormhole_core.so"
if [ -n "${AGAVE_BIN:-}" ]; then SOLANA="$AGAVE_BIN/solana"
elif [ -x "$ROOT/.tools/agave/solana-release/bin/solana" ]; then SOLANA="$ROOT/.tools/agave/solana-release/bin/solana"
else SOLANA="$(command -v solana || true)"; fi
if [ -z "$SOLANA" ] || [ ! -x "$SOLANA" ]; then echo "solana CLI not found. Run: bash scripts/install-agave.sh   (or set AGAVE_BIN)"; exit 1; fi
mkdir -p "$(dirname "$OUT")"
"$SOLANA" program dump -u "${WORMHOLE_SOURCE_RPC:-https://api.devnet.solana.com}" "$ID" "$OUT"
echo "Wormhole core program $ID -> $OUT ($(wc -c < "$OUT" | tr -d ' ') bytes)"
