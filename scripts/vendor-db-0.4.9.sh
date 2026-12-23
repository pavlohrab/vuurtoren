#!/usr/bin/env bash
# Copies what packages/db/src/mixedVersions.test.ts needs of @app/db at v0.4.9 into the test folder.
set -euo pipefail
cd "$(dirname "$0")/.."

tag=v0.4.9
dir=packages/db/test/$tag
# The repository, the Node driver and what the two import.
files="cards course driver-core exam generated hash ids library node projections repository schema suggested types"

rm -rf "$dir"
mkdir -p "$dir"
echo "packages/db/src at the tag $tag without changes, written by scripts/vendor-db-0.4.9.sh." >"$dir/README.md"
for f in $files; do
  git show "$tag:packages/db/src/$f.ts" >"$dir/$f.ts"
done
