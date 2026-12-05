#!/usr/bin/env bash
# Reproducible build of the two on-chain programs Ballmark deploys:
#   percolator.so     percolator-lean core + Ballmark patches C1, C2, C4, C5 and the UpdateMarketAuth role rule
#   limit_matcher.so  percolator-lean LimitMatcher + ownership patch
#   ewma_oracle.so    percolator-lean EwmaOracle (a later upstream commit) + one changed check (patch 0002)
#   fixing_feed.so    Ballmark's price feed for EwmaOracle (programs/oracle/FixingFeed.lean)
#
# Pinned inputs:
#   percolator-lean  https://github.com/aeyakovenko/percolator-lean  9431d6216fa59b9db422c14d8bc6898253835937
#   lean-svm         https://github.com/aeyakovenko/lean-svm         8abb4ca1c14082a67390cc28200eed3ff230c3d0
#   Lean             4.36.0 (from the repositories' lean-toolchain files, installed through elan)
#   patch            programs/patches/0001-ballmark-core-and-limitmatcher.patch
#   percolator-lean  the same repository at 9a1eedf4285f593803e10bd2cf5faa428c255b71 for the oracle (EwmaOracle does not exist at the core's commit)
#   patch            programs/patches/0002-ewma-oracle-impact-fee-budget.patch
#
# Output: programs/elf/{percolator,limit_matcher,ewma_oracle,fixing_feed}.so, checked against programs/SHA256SUMS.
# Only the two program modules are compiled. programs/check-proofs.sh builds the upstream proof files (programs/README.md).
#
# Usage: bash programs/build.sh            (needs git, curl, and about 4 GB of disk for the Lean toolchain)
#        BALLMARK_BUILD_DIR=/some/dir      to choose the working directory (default: programs/.build)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${BALLMARK_BUILD_DIR:-$HERE/.build}"
PERCOLATOR_LEAN_REPO="https://github.com/aeyakovenko/percolator-lean"
PERCOLATOR_LEAN_COMMIT="9431d6216fa59b9db422c14d8bc6898253835937"
LEAN_SVM_REPO="https://github.com/aeyakovenko/lean-svm"
LEAN_SVM_COMMIT="8abb4ca1c14082a67390cc28200eed3ff230c3d0"
PATCH="$HERE/patches/0001-ballmark-core-and-limitmatcher.patch"
ORACLE_COMMIT="9a1eedf4285f593803e10bd2cf5faa428c255b71"
ORACLE_PATCH="$HERE/patches/0002-ewma-oracle-impact-fee-budget.patch"

mkdir -p "$WORK" "$HERE/elf"

if ! command -v lake >/dev/null 2>&1; then
  export ELAN_HOME="${ELAN_HOME:-$WORK/.elan}"
  if [ ! -x "$ELAN_HOME/bin/lake" ]; then
    echo "== installing elan into $ELAN_HOME"
    curl -sSf https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | sh -s -- -y --no-modify-path --default-toolchain none
  fi
  export PATH="$ELAN_HOME/bin:$PATH"
fi

checkout() { # dir repo commit
  if [ ! -d "$1/.git" ]; then git clone --quiet "$2" "$1"; fi
  git -C "$1" fetch --quiet origin
  git -C "$1" reset --quiet --hard
  git -C "$1" clean --quiet -fd
  git -C "$1" checkout --quiet --detach "$3"
}
echo "== fetching pinned sources"
checkout "$WORK/lean-svm" "$LEAN_SVM_REPO" "$LEAN_SVM_COMMIT"
checkout "$WORK/percolator-lean" "$PERCOLATOR_LEAN_REPO" "$PERCOLATOR_LEAN_COMMIT"
checkout "$WORK/percolator-lean-oracle" "$PERCOLATOR_LEAN_REPO" "$ORACLE_COMMIT"

echo "== applying $(basename "$PATCH")"
git -C "$WORK/percolator-lean" apply --whitespace=nowarn "$PATCH"
git -C "$WORK/percolator-lean-oracle" apply --whitespace=nowarn "$ORACLE_PATCH"
cp "$HERE/oracle/FixingFeed.lean" "$WORK/percolator-lean-oracle/Percolator/FixingFeed.lean"

echo "== building the lean-svm compiler"
(cd "$WORK/lean-svm" && lake build)

echo "== compiling the patched programs to sBPF v3"
cd "$WORK/percolator-lean"
lake build Percolator.Program Percolator.LimitMatcher
mkdir -p build
export LEAN_PATH="../lean-svm/.lake/build/lib/lean:.lake/build/lib/lean"
../lean-svm/.lake/build/bin/lean-svm build Percolator.Program Percolator.Program.entrypoint -o build/percolator.so
../lean-svm/.lake/build/bin/lean-svm build Percolator.LimitMatcher Percolator.LimitMatcher.entrypoint -o build/limit_matcher.so
cp build/percolator.so build/limit_matcher.so "$HERE/elf/"

echo "== compiling the oracle programs to sBPF v3"
cd "$WORK/percolator-lean-oracle"
lake build Percolator.EwmaOracle Percolator.FixingFeed
mkdir -p build
../lean-svm/.lake/build/bin/lean-svm build Percolator.EwmaOracle Percolator.EwmaOracle.entrypoint -o build/ewma_oracle.so
../lean-svm/.lake/build/bin/lean-svm build Percolator.FixingFeed Percolator.FixingFeed.entrypoint -o build/fixing_feed.so
cp build/ewma_oracle.so build/fixing_feed.so "$HERE/elf/"

echo "== verifying checksums"
cd "$HERE/elf"
if command -v sha256sum >/dev/null 2>&1; then sha256sum -c ../SHA256SUMS; else shasum -a 256 -c ../SHA256SUMS; fi
echo "== done: $HERE/elf"
