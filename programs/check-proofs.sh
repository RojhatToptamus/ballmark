#!/usr/bin/env bash
# Build every upstream proof file of percolator-lean against the patched program source.
#
# Run programs/build.sh first: it fetches the pinned sources and the toolchain and applies the program patch. This
# script then applies programs/proofs/c1-proof-repairs.patch, builds the whole Percolator library (85 Lake jobs,
# about 5 minutes) and removes the proof patch again, so that the tree stays as build.sh left it.
#
# A passing run means that the upstream theorems still hold for the patched source, with one liveness theorem
# weakened (see programs/README.md, "Proof status"). No theorem covers the code that the patch adds, and the proofs
# are about the Lean source, not the compiled sBPF. A passing run does not make the patched programs verified.
#
# Usage: bash programs/check-proofs.sh      (BALLMARK_BUILD_DIR as in build.sh)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${BALLMARK_BUILD_DIR:-$HERE/.build}"
PROOF_PATCH="$HERE/proofs/c1-proof-repairs.patch"

if [ ! -d "$WORK/percolator-lean/.git" ]; then
  echo "no pinned sources in $WORK; run programs/build.sh first" >&2
  exit 1
fi
if ! command -v lake >/dev/null 2>&1; then
  export ELAN_HOME="${ELAN_HOME:-$WORK/.elan}"
  export PATH="$ELAN_HOME/bin:$PATH"
fi

cd "$WORK/percolator-lean"
if ! git apply --check --reverse --whitespace=nowarn "$HERE/patches/0001-ballmark-core-and-limitmatcher.patch" 2>/dev/null; then
  echo "the program patch is not applied in $WORK/percolator-lean; run programs/build.sh first" >&2
  exit 1
fi
if git apply --check --reverse --whitespace=nowarn "$PROOF_PATCH" 2>/dev/null; then
  echo "== $(basename "$PROOF_PATCH") is still applied from an interrupted run; removing it first"
  git apply --reverse --whitespace=nowarn "$PROOF_PATCH"
fi
echo "== applying $(basename "$PROOF_PATCH")"
git apply --whitespace=nowarn "$PROOF_PATCH"
trap 'git apply --reverse --whitespace=nowarn "$PROOF_PATCH"' EXIT

echo "== building all proof files (lake build Percolator)"
lake build Percolator
echo "== done: every proof file builds against the patched source"
