#!/usr/bin/env bash
# Download the Agave release used for local development into .tools/agave (not committed).
# The programs are sBPF v3, which needs Agave >= 4.4.1; this project is tested with 4.4.2.
set -euo pipefail
VERSION="${AGAVE_VERSION:-v4.4.2}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/.tools/agave"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)  TARGET="aarch64-apple-darwin" ;;
  Darwin-x86_64) TARGET="x86_64-apple-darwin" ;;
  Linux-x86_64)  TARGET="x86_64-unknown-linux-gnu" ;;
  *) echo "unsupported platform $(uname -s)-$(uname -m); install Agave $VERSION manually and set AGAVE_BIN"; exit 1 ;;
esac
if [ -x "$DEST/solana-release/bin/solana-test-validator" ]; then echo "already installed: $DEST/solana-release/bin"; exit 0; fi
mkdir -p "$DEST"
URL="https://github.com/anza-xyz/agave/releases/download/$VERSION/solana-release-$TARGET.tar.bz2"
echo "downloading $URL"
curl -sSfL "$URL" -o "$DEST/solana-release.tar.bz2"
tar -xjf "$DEST/solana-release.tar.bz2" -C "$DEST"
rm "$DEST/solana-release.tar.bz2"
"$DEST/solana-release/bin/solana-test-validator" --version
